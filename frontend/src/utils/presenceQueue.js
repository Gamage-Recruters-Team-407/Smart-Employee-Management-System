// utils/presenceQueue.js
//
// Small client-side queue for Supabase Realtime Presence.
//
// Why this exists
// ---------------
// The Supabase free plan limits Presence traffic. A login rush or several people
// starting a break at the same time can otherwise blow through the limits.
//
// This module does five things:
//   1. Merges rapid changes: only the latest presence payload is kept.
//   2. Rate-limits every actual channel.track() attempt to 5 per 30 seconds.
//   3. Adds login jitter (0–10s) and break-action jitter (0–2s).
//   4. Retries failures with exponential backoff (1s → 30s max).
//   5. Can re-send the latest state after a reconnect.
//
// ─── TUNEABLE CONSTANTS ─────────────────────────────────────────────────────

/** Supabase free plan: max Presence calls per client in the rolling window. */
const MAX_CALLS_PER_WINDOW = 5;

/** Rolling window length (ms). Supabase uses 30 seconds. */
const WINDOW_MS = 30_000;

/** Safety margin added when waiting for a rate-limit slot (ms). */
const RATE_LIMIT_BUFFER_MS = 100;

/** Random delay before the first track() after login (0 – 10 seconds). */
const LOGIN_JITTER_MAX_MS = 10_000;

/** Random delay before a break start/end track() (0 – 2 seconds). */
const BREAK_JITTER_MAX_MS = 2_000;

/** Short debounce so several changes in the same tick become one update. */
const DEFAULT_DEBOUNCE_MS = 50;

/** Retry backoff: first delay (ms). */
const RETRY_BASE_MS = 1_000;

/** Retry backoff: maximum delay (ms). */
const RETRY_MAX_MS = 30_000;

/** Extra randomness on retries so every client does not retry together (ms). */
const RETRY_JITTER_MAX_MS = 1_000;

// ─── HELPERS ───────────────────────────────────────────────────────────────

const rand = (maxMs) => Math.floor(Math.random() * maxMs);

/** Stable key used to avoid re-sending an unchanged payload. */
const payloadKey = (payload) => {
  if (!payload) return '';
  return [
    payload.userId ?? '',
    payload.name ?? '',
    payload.status ?? '',
    payload.breakType ?? '',
    payload.breakStartedAt ?? '',
  ].join('|');
};

/**
 * createPresenceQueue(channel, options)
 *
 * @param {object} channel        A subscribed Supabase RealtimeChannel.
 * @param {object} [options]
 * @param {(err: Error, attempt: number) => void} [options.onError]
 * @param {(waitMs: number) => void} [options.onRateLimited]
 *
 * @returns {{ track, resendLatest, scheduleRetry, hasDesiredState, untrack, destroy }}
 */
export function createPresenceQueue(channel, options = {}) {
  const { onError, onRateLimited } = options;
  const isDev = Boolean(import.meta?.env?.DEV);

  // Timestamps of actual channel.track() attempts (including retries).
  // This is what keeps us under "5 Presence calls / client / 30 seconds".
  const attemptLog = [];

  // The latest desired state. Older states are intentionally discarded.
  let desiredPayload = null;
  let desiredKey = '';

  // What we last sent successfully, used to skip no-op updates.
  let lastSentKey = '';
  let forceNextSend = false;

  // One timer only: jitter, debounce, rate-limit wait and retry all use it.
  let timer = null;

  // Prevent overlapping channel.track() calls.
  let running = false;
  let rerunRequested = false;

  // Retry counter resets after a successful send.
  let retryAttempt = 0;

  // Once stopped, no new sends or retries are allowed.
  let stopped = false;

  // ── Rate-limit helpers ────────────────────────────────────────────────────
  const pruneAttempts = (now) => {
    while (attemptLog.length && now - attemptLog[0] >= WINDOW_MS) {
      attemptLog.shift();
    }
  };

  /** Returns 0 if a slot is free, otherwise ms until the oldest slot expires. */
  const waitForSlot = (now) => {
    pruneAttempts(now);
    if (attemptLog.length < MAX_CALLS_PER_WINDOW) return 0;
    return WINDOW_MS - (now - attemptLog[0]) + RATE_LIMIT_BUFFER_MS;
  };

  // ── Timer ─────────────────────────────────────────────────────────────────
  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const schedule = (delayMs = 0) => {
    if (stopped) return;
    clearTimer();
    timer = setTimeout(run, Math.max(0, delayMs));
  };

  // ── Retry helper ──────────────────────────────────────────────────────────
  const scheduleBackoffRetry = (err) => {
    if (stopped || !desiredPayload) return;

    retryAttempt += 1;

    // Backoff: 1s, 2s, 4s, ... capped at 30s, plus small jitter.
    const backoff = Math.min(
      RETRY_BASE_MS * 2 ** (retryAttempt - 1),
      RETRY_MAX_MS
    );
    const jitter = rand(RETRY_JITTER_MAX_MS);

    // Also respect the free-plan window before retrying.
    const slotWait = waitForSlot(Date.now());
    const delay = Math.max(backoff + jitter, slotWait);

    onError?.(err, retryAttempt);

    if (isDev) {
      console.warn(
        `[presenceQueue] track() failed (attempt ${retryAttempt}). ` +
        `Retrying in ${delay}ms. This also covers tenant_events / ` +
        `"client disconnected for exceeding limit" responses.`,
        err
      );
    }

    schedule(delay);
  };

  // ── Send loop ─────────────────────────────────────────────────────────────
  async function run() {
    timer = null;
    if (stopped) return;

    // A send is already in flight. Remember that we should run again after it.
    if (running) {
      rerunRequested = true;
      return;
    }

    if (!desiredPayload) return;

    // Nothing changed since the last successful send.
    if (!forceNextSend && desiredKey === lastSentKey) return;

    // Supabase call budget is shared across login, breaks and retries.
    const now = Date.now();
    const waitMs = waitForSlot(now);
    if (waitMs > 0) {
      if (isDev) {
        console.log(`[presenceQueue] Rate limit reached, waiting ${waitMs}ms`);
      }
      onRateLimited?.(waitMs);
      schedule(waitMs);
      return;
    }

    const payload = desiredPayload;
    const key = desiredKey;

    running = true;
    attemptLog.push(Date.now()); // Count this attempt *before* calling track().

    try {
      // supabase-js v2 resolves to 'ok' | 'timed out' | 'error'.
      // Some versions resolve undefined on success, so treat that as ok too.
      const result = await channel.track(payload);
      if (result && result !== 'ok') {
        throw new Error(`Supabase track() returned "${result}"`);
      }

      if (stopped) return;

      lastSentKey = key;
      retryAttempt = 0;
      forceNextSend = false;
      running = false;

      if (isDev) {
        console.log('[presenceQueue] track() sent:', payload);
      }

      // A newer state arrived while we were sending. Send it next.
      if (desiredKey !== key) {
        schedule(0);
      } else if (rerunRequested) {
        rerunRequested = false;
        schedule(0);
      }
    } catch (err) {
      running = false;
      rerunRequested = false;
      scheduleBackoffRetry(err);
    }
  }

  // ── Public API ────────────────────────────────────────────────────────────

  /**
   * Queue the latest presence state.
   *
   * @param {object} payload
   * @param {object} [opts]
   * @param {boolean} [opts.isLogin=false]       Apply 0–10s login jitter.
   * @param {boolean} [opts.isBreakAction=false] Apply 0–2s break jitter.
   */
  function track(payload, opts = {}) {
    if (stopped || !payload) return;

    // Replace, don't append: only the newest state matters.
    // Do not clear forceNextSend here: a pending reconnect re-send must survive
    // an immediate track() call (e.g. a break ending right after reconnecting).
    desiredPayload = payload;
    desiredKey = payloadKey(payload);

    let delay = DEFAULT_DEBOUNCE_MS;
    if (opts.isLogin) {
      delay = rand(LOGIN_JITTER_MAX_MS);
    } else if (opts.isBreakAction) {
      delay = rand(BREAK_JITTER_MAX_MS);
    }

    // If a flush is already in flight, mark it so the latest state is sent next.
    if (running) rerunRequested = true;

    schedule(delay);
  }

  /**
   * Re-send the latest state after Supabase reconnects.
   * A reconnect creates a fresh presence state on the server, so an unchanged
   * payload still has to be tracked again.
   */
  function resendLatest() {
    if (stopped || !desiredPayload) return;
    forceNextSend = true;
    retryAttempt = 0;
    schedule(0);
  }

  /**
   * Trigger an exponential-backoff retry when an async Realtime `system` event
   * (such as `tenant_events` or rate-limit rejection) reports an error.
   */
  function scheduleRetry(err) {
    if (stopped || !desiredPayload) return;
    forceNextSend = true;
    if (running) {
      rerunRequested = true;
      return;
    }
    scheduleBackoffRetry(err);
  }

  /** True once at least one presence state has been queued. */
  function hasDesiredState() {
    return Boolean(desiredPayload);
  }

  /** Latest queued presence payload (or null if none). */
  function getDesiredPayload() {
    return desiredPayload;
  }

  /** Stop future sends and remove this client from the channel. */
  async function untrack() {
    stopped = true;
    clearTimer();
    desiredPayload = null;
    desiredKey = '';
    try {
      await channel.untrack();
      if (isDev) console.log('[presenceQueue] untrack() called');
    } catch (err) {
      console.warn('[presenceQueue] untrack() error:', err);
    }
  }

  /** Release timers. Call after untrack()/removeChannel(). */
  function destroy() {
    stopped = true;
    clearTimer();
    desiredPayload = null;
    desiredKey = '';
    attemptLog.length = 0;
  }

  return {
    track,
    resendLatest,
    scheduleRetry,
    hasDesiredState,
    getDesiredPayload,
    untrack,
    destroy,
  };
}

export default createPresenceQueue;

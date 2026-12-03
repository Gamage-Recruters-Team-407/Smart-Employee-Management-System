// context/PresenceContext.jsx
//
// Supabase Realtime Presence replaces the custom Socket.IO presence server.
//
// Employees
//   • join one shared channel: "presence-room"
//   • presence key = employee id, so two browser tabs count as one employee
//   • call track() with a tiny payload:
//       { userId, name, status, breakType, breakStartedAt }
//
// Admins / HR
//   • subscribe to the same channel but never call track()
//   • listen to sync / join / leave
//   • rebuild presenceMap from presenceState() at most once every 500ms
//
// Anything not present in presenceState() is treated as offline by the admin UI.

/* eslint-disable react-refresh/only-export-components */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { isSupabaseConfigured, supabase } from '../lib/supabaseClient';
import { createPresenceQueue } from '../utils/presenceQueue';
import { getAllowedBreakSeconds, getBreakLabel } from '../config/breakConfig';
import { useAuth } from './AuthContext';
import API from '../services/api';

/** All employees and admins join this single channel. */
const CHANNEL_NAME = 'presence-room';

/** Admin UI batch interval: at most one re-render every 500ms. */
const ADMIN_BATCH_MS = 500;

/** Cross-tab sync channel so two tabs of the same employee stay aligned on breaks. */
const SYNC_CHANNEL_NAME = 'sems-presence-sync';

const PresenceContext = createContext(null);

const getUserObjectId = (user) => String(user?.id || user?._id || '');

const getPresenceKey = (user) =>
  String(
    user?.employeeId ||
    user?.employee?.employeeId ||
    getUserObjectId(user)
  );

const getUserName = (user) =>
  user?.name || user?.employee?.firstName || user?.email || 'Employee';

/**
 * Multiple tabs share the same presence key, so Supabase returns an array.
 * Prefer an "on_break" entry (latest break wins) so the admin sees the active
 * break instead of an "online" tab.
 */
const pickPresenceEntry = (entries) => {
  if (!Array.isArray(entries) || entries.length === 0) return null;

  const onBreak = entries.filter((entry) => entry?.status === 'on_break');
  if (onBreak.length > 0) {
    return onBreak.sort(
      (a, b) =>
        new Date(b.breakStartedAt || 0).getTime() -
        new Date(a.breakStartedAt || 0).getTime()
    )[0];
  }

  return entries[0];
};

const buildPayload = (user, status, breakType = null, breakStartedAt = null) => ({
  userId: getUserObjectId(user),
  name: getUserName(user),
  status, // 'online' | 'on_break'
  breakType,
  breakStartedAt,
});

export const PresenceProvider = ({ children }) => {
  const { user } = useAuth();

  // 'connected' | 'reconnecting' | 'disconnected'
  const [wsStatus, setWsStatus] = useState('disconnected');

  // Admin/HR only: Map<presenceKey (employeeId), presencePayload>
  const [presenceMap, setPresenceMap] = useState(() => new Map());

  // Employee only: last /attendance/break/status response
  const [breakStatus, setBreakStatus] = useState(null);
  const [onlineStatus, setOnlineStatus] = useState('Offline');

  const channelRef = useRef(null);
  const queueRef = useRef(null);
  const batchTimerRef = useRef(null);
  const broadcastRef = useRef(null);
  const presenceKeyRef = useRef('');

  // Keep the newest requestBreakStatus without making the channel effect
  // restart every time this callback identity changes.
  const requestBreakStatusRef = useRef(null);

  // ── Database fallback: restore a running break after refresh ─────────────
  const requestBreakStatus = useCallback(async () => {
    if (!user || user.role !== 'Employee') return null;

    try {
      const response = await API.get('/attendance/break/status');
      const data = response.data?.data || response.data || {};

      setBreakStatus(data);

      if (data?.isOnBreak && data?.currentBreak) {
        setOnlineStatus(getBreakLabel(data.currentBreak.type));
      } else if (data?.onlineStatus) {
        setOnlineStatus(data.onlineStatus);
      }

      return data;
    } catch (err) {
      console.error('[PresenceContext] break status error:', err);
      return null;
    }
  }, [user]);

  useEffect(() => {
    requestBreakStatusRef.current = requestBreakStatus;
  }, [requestBreakStatus]);

  // ── Admin: map raw presenceState() → Map<key, payload> ───────────────────
  const applyPresenceState = useCallback((rawState) => {
    const next = new Map();

    Object.entries(rawState || {}).forEach(([key, entries]) => {
      const entry = pickPresenceEntry(entries);
      if (entry) next.set(String(key), entry);
    });

    setPresenceMap(next);
  }, []);

  // ── Admin: coalesce join/leave/sync events into one UI update / 500ms ────
  const scheduleAdminFlush = useCallback(
    (channel) => {
      if (batchTimerRef.current) return; // already scheduled

      batchTimerRef.current = setTimeout(() => {
        batchTimerRef.current = null;
        // Read the state at flush time so it is always the freshest snapshot.
        applyPresenceState(channel.presenceState());
      }, ADMIN_BATCH_MS);
    },
    [applyPresenceState]
  );

  // ── Main channel lifecycle ────────────────────────────────────────────────
  useEffect(() => {
    const presenceKey = getPresenceKey(user);
    presenceKeyRef.current = presenceKey;

    // Logged out / not enough identity: tear everything down.
    if (!user || !presenceKey) {
      if (channelRef.current) {
        const oldQueue = queueRef.current;
        const oldChannel = channelRef.current;
        channelRef.current = null;
        queueRef.current = null;
        if (user?.role === 'Employee') {
          oldQueue?.untrack().finally(() => {
            oldQueue?.destroy();
            supabase.removeChannel(oldChannel);
          });
        } else {
          oldQueue?.destroy();
          supabase.removeChannel(oldChannel);
        }
      }
      // Reset the exposed snapshot after logout. Suppressed because these state
      // values mirror the now-empty identity and cannot be derived during render
      // without changing the provider's public API.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setWsStatus('disconnected');
      setPresenceMap(new Map());
      setOnlineStatus('Offline');
      return;
    }

    // Missing env vars: do not spin up a channel against the placeholder URL.
    if (!isSupabaseConfigured) return;

    const isAdmin = user.role === 'Admin' || user.role === 'HR';
    const isEmployee = user.role === 'Employee';

    let cancelled = false;
    let firstSubscription = true;

    // StrictMode runs effects twice in development. Remove any stale channel
    // with the same topic before creating a new one.
    supabase.getChannels().forEach((existing) => {
      if (
        existing.topic === CHANNEL_NAME ||
        existing.topic === `realtime:${CHANNEL_NAME}`
      ) {
        supabase.removeChannel(existing);
      }
    });

    const channel = supabase.channel(CHANNEL_NAME, {
      config: {
        // One presence key per employee → two tabs appear as one employee.
        presence: { key: presenceKey },
      },
    });

    const queue = createPresenceQueue(channel, {
      onError: (err, attempt) => {
        console.warn(`[PresenceContext] presence send retry #${attempt}`, err);
      },
    });

    channelRef.current = channel;
    queueRef.current = queue;

    // ── Admin / HR listeners ─────────────────────────────────────────────
    if (isAdmin) {
      const onPresenceEvent = () => scheduleAdminFlush(channel);
      channel
        .on('presence', { event: 'sync' }, onPresenceEvent)
        .on('presence', { event: 'join' }, onPresenceEvent)
        .on('presence', { event: 'leave' }, onPresenceEvent);
    }

    // ── System error listener (tenant_events / rate-limit disconnects) ───
    channel.on('system', {}, (payload) => {
      if (cancelled) return;
      const msg = String(payload?.message || payload?.extension || '');
      const isLimitOrError =
        payload?.status === 'error' ||
        /tenant_events|rate|limit|exceeded/i.test(msg);

      if (isLimitOrError) {
        console.warn('[PresenceContext] Realtime system notice:', payload);
        if (isEmployee) {
          queue.scheduleRetry(new Error(msg || 'Realtime system error'));
        }
      }
    });

    // ── Cross-tab sync for employees with multiple tabs open ─────────────
    let bc = null;
    if (isEmployee && typeof BroadcastChannel !== 'undefined') {
      bc = new BroadcastChannel(SYNC_CHANNEL_NAME);
      broadcastRef.current = bc;
      bc.onmessage = (event) => {
        const msg = event.data;
        if (!msg || msg.presenceKey !== presenceKey) return;

        if (msg.action === 'start') {
          const label = getBreakLabel(msg.breakType);
          queue.track(
            buildPayload(user, 'on_break', msg.breakType, msg.breakStartedAt),
            { isBreakAction: true }
          );
          setOnlineStatus(label);
          setBreakStatus((prev) => ({
            ...(prev || {}),
            isOnBreak: true,
            onlineStatus: label,
            currentBreak: {
              type: msg.breakType,
              label,
              startTime: msg.breakStartedAt,
            },
          }));
        } else if (msg.action === 'end') {
          queue.track(buildPayload(user, 'online'), { isBreakAction: true });
          setOnlineStatus('Online');
          setBreakStatus((prev) => ({
            ...(prev || {}),
            isOnBreak: false,
            onlineStatus: 'Online',
            currentBreak: null,
          }));
        }
      };
    }

    // ── Browser offline listener for immediate local UI feedback ──────────
    const handleBrowserOffline = () => {
      if (cancelled) return;
      setWsStatus('reconnecting');
      if (isEmployee) setOnlineStatus('Offline');
    };
    window.addEventListener('offline', handleBrowserOffline);

    // ── Tab close: leave cleanly instead of waiting for server timeout ────
    // Skip bfcache hides: the page is kept alive and restored, so keep the
    // channel subscribed. Supabase removes the entry when the socket drops.
    const handlePageHide = (event) => {
      if (event.persisted) return;
      if (isEmployee) {
        queue.untrack();
      }
      queue.destroy();
      supabase.removeChannel(channel);
      if (channelRef.current === channel) channelRef.current = null;
      if (queueRef.current === queue) queueRef.current = null;
    };
    window.addEventListener('pagehide', handlePageHide);

    // ── Subscribe ────────────────────────────────────────────────────────
    channel.subscribe(async (status) => {
      if (cancelled) return;

      if (import.meta.env.DEV) {
        console.log('[PresenceContext] channel status:', status);
      }

      if (status === 'SUBSCRIBED') {
        setWsStatus('connected');

        if (isAdmin) {
          scheduleAdminFlush(channel);
          return;
        }

        if (!isEmployee) return;

        if (firstSubscription) {
          firstSubscription = false;

          // Restore a break that was already running before a page refresh.
          const data = await requestBreakStatusRef.current?.();
          if (cancelled || queue.hasDesiredState()) return;

          const activeBreak = data?.isOnBreak ? data.currentBreak : null;
          const onBreak = Boolean(activeBreak?.type);

          setOnlineStatus(onBreak ? getBreakLabel(activeBreak.type) : 'Online');

          queue.track(
            buildPayload(
              user,
              onBreak ? 'on_break' : 'online',
              onBreak ? activeBreak.type : null,
              onBreak
                ? activeBreak.startTime || new Date().toISOString()
                : null
            ),
            { isLogin: true } // 0–10s jitter spreads the morning login rush
          );
        } else {
          // Reconnected: server presence was reset, so re-send the latest state.
          const latest = queue.getDesiredPayload();
          if (latest) {
            setOnlineStatus(
              latest.status === 'on_break'
                ? getBreakLabel(latest.breakType)
                : 'Online'
            );
          }
          queue.resendLatest();
        }
        return;
      }

      if (
        status === 'CHANNEL_ERROR' ||
        status === 'TIMED_OUT' ||
        status === 'CLOSED'
      ) {
        // Do not set disconnected here: supabase-js reconnects automatically.
        setWsStatus('reconnecting');
        if (isEmployee) setOnlineStatus('Offline');
      }
    });

    // ── Cleanup on unmount / user change / logout ────────────────────────
    return () => {
      cancelled = true;
      window.removeEventListener('offline', handleBrowserOffline);
      window.removeEventListener('pagehide', handlePageHide);

      if (bc) {
        bc.close();
        if (broadcastRef.current === bc) broadcastRef.current = null;
      }

      if (batchTimerRef.current) {
        clearTimeout(batchTimerRef.current);
        batchTimerRef.current = null;
      }

      if (channelRef.current === channel) channelRef.current = null;
      if (queueRef.current === queue) queueRef.current = null;

      if (isEmployee) {
        queue.untrack().finally(() => {
          queue.destroy();
          supabase.removeChannel(channel);
        });
      } else {
        queue.destroy();
        supabase.removeChannel(channel);
      }

      setWsStatus('disconnected');
    };
    // Presence setup only depends on identity/role, not on every profile field
    // change. Profile edits do not need to rebuild the channel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?._id, user?.id, user?.role, user?.employeeId, user?.employee?.employeeId]);

  // ── Employee break actions ────────────────────────────────────────────────
  const trackBreakStart = useCallback(
    (breakType, breakStartedAt) => {
      if (!user || !queueRef.current) return;

      const startedAt = breakStartedAt || new Date().toISOString();
      const label = getBreakLabel(breakType);

      queueRef.current.track(
        buildPayload(user, 'on_break', breakType, startedAt),
        { isBreakAction: true } // 0–2s jitter
      );

      broadcastRef.current?.postMessage({
        presenceKey: presenceKeyRef.current,
        action: 'start',
        breakType,
        breakStartedAt: startedAt,
      });

      setOnlineStatus(label);
      setBreakStatus((prev) => {
        const prevTaken = Array.isArray(prev?.takenBreaks) ? prev.takenBreaks : [];
        return {
          ...(prev || {}),
          isOnBreak: true,
          onlineStatus: label,
          takenBreaks: prevTaken.includes(breakType)
            ? prevTaken
            : [...prevTaken, breakType],
          currentBreak: {
            type: breakType,
            label,
            startTime: startedAt,
            remainingSeconds: getAllowedBreakSeconds(
              breakType,
              new Date(startedAt).getTime()
            ),
          },
        };
      });
    },
    [user]
  );

  const trackBreakEnd = useCallback(() => {
    if (!user || !queueRef.current) return;

    queueRef.current.track(
      buildPayload(user, 'online'),
      { isBreakAction: true } // 0–2s jitter
    );

    broadcastRef.current?.postMessage({
      presenceKey: presenceKeyRef.current,
      action: 'end',
    });

    setOnlineStatus('Online');
    setBreakStatus((prev) => ({
      ...(prev || {}),
      isOnBreak: false,
      onlineStatus: 'Online',
      currentBreak: null,
    }));
  }, [user]);

  const value = useMemo(
    () => ({
      wsStatus,
      presenceMap,
      trackBreakStart,
      trackBreakEnd,
      fetchBreakStatus: requestBreakStatus,
      breakStatus,
      onlineStatus,
    }),
    [
      wsStatus,
      presenceMap,
      trackBreakStart,
      trackBreakEnd,
      requestBreakStatus,
      breakStatus,
      onlineStatus,
    ]
  );

  return (
    <PresenceContext.Provider value={value}>
      {children}
    </PresenceContext.Provider>
  );
};

export const usePresence = () => {
  const ctx = useContext(PresenceContext);
  if (!ctx) throw new Error('usePresence must be used inside <PresenceProvider>');
  return ctx;
};

export default PresenceContext;

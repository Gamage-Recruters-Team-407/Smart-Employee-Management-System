// config/breakConfig.js
//
// Single place for break labels, windows, and durations used by the UI.
// These values mirror backend/controllers/attendanceController.js BREAK_CONFIG.
// If the business rule changes (e.g. all breaks become 15 minutes), change it here
// and in the backend controller so the timer and the database stay consistent.

export const BREAK_DURATIONS_MINUTES = {
  breakfast: 15,
  lunch: 60,
  tea: 15,
};

export const BREAK_LABELS = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  tea: 'Tea Time',
};

export const BREAK_WINDOWS = {
  breakfast: { start: { hours: 10, minutes: 0 }, end: { hours: 11, minutes: 0 } },
  lunch: { start: { hours: 12, minutes: 30 }, end: { hours: 14, minutes: 30 } },
  tea: { start: { hours: 15, minutes: 0 }, end: { hours: 16, minutes: 0 } },
};

export const getBreakLabel = (breakType) =>
  BREAK_LABELS[breakType] || breakType || 'Break';

export const getBreakDurationSeconds = (breakType) =>
  (BREAK_DURATIONS_MINUTES[breakType] || 15) * 60;

/**
 * Compute the allowed break duration in seconds from `startedAtMs`, capped by
 * the end of the break window (mirroring backend `calculateRemainingBreakTime`).
 * For example, starting Lunch (window 12:30–14:30) at 14:15 allows 15 minutes,
 * not 60 minutes.
 */
export const getAllowedBreakSeconds = (breakType, startedAtMs) => {
  const maxDurationSeconds = getBreakDurationSeconds(breakType);
  const win = BREAK_WINDOWS[breakType];
  if (!win || !Number.isFinite(startedAtMs)) return maxDurationSeconds;

  const started = new Date(startedAtMs);
  const startedSecondsOfDay =
    started.getHours() * 3600 + started.getMinutes() * 60 + started.getSeconds();
  const windowStartSeconds = win.start.hours * 3600 + win.start.minutes * 60;
  const windowEndSeconds = win.end.hours * 3600 + win.end.minutes * 60;

  if (
    startedSecondsOfDay >= windowStartSeconds &&
    startedSecondsOfDay <= windowEndSeconds
  ) {
    return Math.min(
      maxDurationSeconds,
      Math.max(0, windowEndSeconds - startedSecondsOfDay)
    );
  }

  return maxDurationSeconds;
};

export const computeBreakEndTimestamp = (remainingSeconds) =>
  Date.now() + Math.max(0, Number(remainingSeconds) || 0) * 1000;

/**
 * Compute remaining seconds against a wall-clock end timestamp so laptop sleep
 * or background-tab timer throttling never freezes the countdown.
 */
export const computeRemainingSecondsFromEnd = (endAtMs, nowMs = Date.now()) => {
  if (!Number.isFinite(endAtMs)) return 0;
  return Math.max(0, Math.ceil((endAtMs - nowMs) / 1000));
};

/**
 * Compute currently available breaks locally from the browser clock so the UI
 * does not need to poll `/attendance/break/status` every 30 seconds.
 */
export const computeAvailableBreaks = (
  takenBreaks = [],
  activeBreakType = null,
  now = new Date()
) => {
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const available = [];

  for (const [type, win] of Object.entries(BREAK_WINDOWS)) {
    const startMinutes = win.start.hours * 60 + win.start.minutes;
    const endMinutes = win.end.hours * 60 + win.end.minutes;

    if (currentMinutes < startMinutes || currentMinutes > endMinutes) continue;
    if (takenBreaks.includes(type) && activeBreakType !== type) continue;

    const duration = BREAK_DURATIONS_MINUTES[type] || 15;
    const remainingMinutes = Math.min(duration, Math.max(0, endMinutes - currentMinutes));
    if (remainingMinutes > 0) {
      available.push({
        type,
        label: getBreakLabel(type),
        duration,
        remainingMinutes: Math.floor(remainingMinutes),
        remainingSeconds: Math.floor(remainingMinutes * 60),
      });
    }
  }

  return available;
};

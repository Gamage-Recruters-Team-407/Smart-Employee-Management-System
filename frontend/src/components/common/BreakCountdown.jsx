import { getAllowedBreakSeconds } from "../../config/breakConfig";

/** Any break longer than 15 minutes turns red on the admin dashboard. */
const BREAK_ALERT_SECONDS = 15 * 60;

/**
 * Admin-side live break countdown.
 * Computes elapsed/remaining time locally from `breakStartedAt` and `nowMs` —
 * no per-second network messages are sent.
 */
const BreakCountdown = ({ breakType, breakStartedAt, nowMs }) => {
  const startedMs = new Date(breakStartedAt).getTime();
  if (!breakType || !Number.isFinite(startedMs)) return <>—</>;

  const totalSeconds = getAllowedBreakSeconds(breakType, startedMs);
  const elapsedSeconds = Math.floor((nowMs - startedMs) / 1000);
  const remainingSeconds = totalSeconds - elapsedSeconds;
  const overrun = remainingSeconds < 0;
  const overFifteenMinutes = elapsedSeconds > BREAK_ALERT_SECONDS;
  const alert = overrun || overFifteenMinutes;
  const displaySeconds = Math.abs(remainingSeconds);
  const minutes = Math.floor(displaySeconds / 60);
  const seconds = displaySeconds % 60;

  return (
    <span
      className={
        alert
          ? "font-mono font-bold text-red-600"
          : remainingSeconds <= 60
            ? "font-mono font-semibold text-amber-600"
            : "font-mono text-gray-700"
      }
      title={
        overrun
          ? "Break overrun"
          : overFifteenMinutes
            ? "Break has been running for more than 15 minutes"
            : "Time remaining in break"
      }
    >
      {overrun ? "+" : ""}
      {String(minutes).padStart(2, "0")}:{String(seconds).padStart(2, "0")}
      {overrun ? " over" : " left"}
    </span>
  );
};

export default BreakCountdown;

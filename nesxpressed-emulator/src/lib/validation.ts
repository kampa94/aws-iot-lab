/** Largest delay accepted by Node timers without overflowing. */
export const MAX_TIMER_INTERVAL_MS = 2_147_483_647;

/** True for finite numbers strictly greater than zero. */
export function isFinitePositive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** True for timer intervals in the supported 1..MAX_TIMER_INTERVAL_MS range. */
export function isValidTimerInterval(value: number): boolean {
  return (
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_TIMER_INTERVAL_MS
  );
}

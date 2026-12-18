/** Message text for an Error, or the string form of an arbitrary thrown value. */
export function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** CLI-facing message for an Error, with a caller-specific fallback. */
export function errorMessage(
  error: unknown,
  fallback = "unknown error",
): string {
  return error instanceof Error ? error.message : fallback;
}

/** Single `nesxpressed: <message>` error line format for stderr writers. */
export function formatNesxpressedError(message: string): string {
  return `nesxpressed: ${message}\n`;
}

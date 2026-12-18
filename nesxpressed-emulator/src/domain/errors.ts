/** Stable codes for expected coffee-domain errors. */
export type DomainErrorCode =
  | "MACHINE_NOT_READY"
  | "BREW_IN_PROGRESS"
  | "INSUFFICIENT_WATER"
  | "INSUFFICIENT_COFFEE"
  | "WATER_CAPACITY_EXCEEDED"
  | "COFFEE_CAPACITY_EXCEEDED"
  | "INVALID_AMOUNT"
  | "INVALID_TICK"
  | "INVALID_CONFIGURATION"
  | "INVALID_SNAPSHOT";

/** Expected error that can be displayed without a stack trace. */
export class DomainError extends Error {
  public readonly code: DomainErrorCode;

  public constructor(code: DomainErrorCode, message: string) {
    super(message);
    this.name = "DomainError";
    this.code = code;
  }
}

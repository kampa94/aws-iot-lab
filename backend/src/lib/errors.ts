import type {Logger} from "@nestjs/common";

export const NON_ERROR_VALUE_MESSAGE = "A non-error value was thrown.";

export function errorName(error: unknown): string {
    return error instanceof Error ? error.name : "UnknownError";
}

export function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : NON_ERROR_VALUE_MESSAGE;
}

export function isNamedError(error: unknown, name: string): boolean {
    return error instanceof Error && error.name === name;
}

/** Logs a failed operation with the normalized error name and message. */
export function logError(
    logger: Logger,
    operation: string,
    error: unknown,
): void {
    logger.error(
        `${operation} failed (${errorName(error)}): ${errorMessage(error)}`,
    );
}

/**
 * Creates the per-module `throwUnavailable(operation, error)` helper: it logs
 * the failed operation and throws the custom error built by createError.
 */
export function createUnavailableThrower(
    logger: Logger,
    logLabel: string,
    createError: (operation: string) => Error,
): (operation: string, error: unknown) => never {
    return (operation: string, error: unknown): never => {
        logError(logger, `${logLabel} ${operation}`, error);
        throw createError(operation);
    };
}

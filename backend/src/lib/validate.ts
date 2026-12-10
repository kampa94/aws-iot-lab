export const DEFAULT_TELEMETRY_LIMIT = 100;
export const MAX_TELEMETRY_LIMIT = 100;

const MAX_BUCKET_SECONDS = Math.floor(Number.MAX_SAFE_INTEGER / 1000);
const ISO_8601_PATTERN =
    /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

export class ValidationError extends Error {
    public readonly code: string = "INVALID_PARAMETER";

    public constructor(message: string) {
        super(message);
        this.name = "ValidationError";
    }
}

export class LimitExceededError extends ValidationError {
    public override readonly code = "LIMIT_EXCEEDED";

    public constructor(message: string) {
        super(message);
        this.name = "LimitExceededError";
    }
}

export interface TimeWindow {
    readonly from: string;
    readonly to: string;
}

export function parseDeviceId(value: unknown): string {
    if (typeof value !== "string" || value.trim().length === 0) {
        throw new ValidationError("deviceId must be a non-empty string.");
    }
    return value.trim();
}

function validCalendarDate(match: RegExpExecArray): boolean {
    const yearText = match[1];
    const monthText = match[2];
    const dayText = match[3];
    if (yearText === undefined || monthText === undefined || dayText === undefined) {
        return false;
    }
    const year = Number(yearText);
    const month = Number(monthText);
    const day = Number(dayText);
    const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const monthLengths = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    const monthLength = monthLengths[month - 1];
    return monthLength !== undefined && day >= 1 && day <= monthLength;
}

/** Accepts common ISO 8601 date and date-time forms and returns canonical UTC. */
export function parseIso(value: unknown, parameter: "from" | "to"): string {
    if (typeof value !== "string" || value.trim().length === 0) {
        throw new ValidationError(`${parameter} is required and must be ISO 8601.`);
    }
    const input = value.trim();
    const match = ISO_8601_PATTERN.exec(input);
    const timestamp = Date.parse(input);
    if (
        match === null ||
        !validCalendarDate(match) ||
        !Number.isFinite(timestamp)
    ) {
        throw new ValidationError(`${parameter} must be a valid ISO 8601 date.`);
    }
    return new Date(timestamp).toISOString();
}

export function parseTimeWindow(from: unknown, to: unknown): TimeWindow {
    const window = {
        from: parseIso(from, "from"),
        to: parseIso(to, "to"),
    };
    if (Date.parse(window.from) > Date.parse(window.to)) {
        throw new ValidationError("from must be less than or equal to to.");
    }
    return window;
}

function integerParameter(value: unknown): number {
    if (typeof value !== "string" || !/^-?\d+$/.test(value.trim())) {
        throw new ValidationError("Parameter must be an integer.");
    }
    return Number(value.trim());
}

export function parseLimit(value: unknown): number {
    if (value === undefined) {
        return DEFAULT_TELEMETRY_LIMIT;
    }
    const limit = integerParameter(value);
    if (!Number.isSafeInteger(limit) || limit < 1) {
        throw new ValidationError("limit must be an integer greater than or equal to 1.");
    }
    if (limit > MAX_TELEMETRY_LIMIT) {
        throw new LimitExceededError(
            `limit must be less than or equal to ${MAX_TELEMETRY_LIMIT}.`,
        );
    }
    return limit;
}

export function parseBucket(value: unknown): number {
    if (value === undefined) {
        throw new ValidationError("bucket is required and must be a positive integer.");
    }
    const bucket = integerParameter(value);
    if (
        !Number.isSafeInteger(bucket) ||
        bucket < 1 ||
        bucket > MAX_BUCKET_SECONDS
    ) {
        throw new ValidationError("bucket must be a positive integer of seconds.");
    }
    return bucket;
}

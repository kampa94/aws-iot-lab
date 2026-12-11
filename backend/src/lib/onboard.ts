import {ValidationError} from "./validate";

export const MAX_ONBOARD_DEVICE_ID_LENGTH = 128;

/** AWS IoT ThingName: letters, digits, ":", "_" and "-", 1 to 128 characters. */
const ONBOARD_DEVICE_ID_PATTERN = /^[a-zA-Z0-9:_-]{1,128}$/;

/** Creates the onboard_list table when missing; runs at module bootstrap. */
export const ONBOARD_TABLE_SQL =
    "CREATE TABLE IF NOT EXISTS onboard_list ("
    + "device_id TEXT PRIMARY KEY, "
    + "status TEXT NOT NULL DEFAULT 'pending' "
    + "CHECK (status IN ('pending','claimed')), "
    + "created_at TIMESTAMPTZ NOT NULL DEFAULT now(), "
    + "claimed_at TIMESTAMPTZ)";

export const INSERT_ONBOARD_SQL =
    "INSERT INTO onboard_list (device_id) VALUES ($1) "
    + "RETURNING device_id, status, created_at, claimed_at";

export const SELECT_ONBOARD_SQL =
    "SELECT device_id, status, created_at, claimed_at "
    + "FROM onboard_list "
    + "ORDER BY created_at DESC, device_id ASC";

export const DELETE_ONBOARD_SQL =
    "DELETE FROM onboard_list WHERE device_id = $1";

export interface OnboardRow {
    readonly deviceId: string;
    readonly status: "pending" | "claimed";
    readonly createdAt: string;
    readonly claimedAt: string | null;
}

export interface OnboardDbRow {
    readonly device_id: string;
    readonly status: string;
    readonly created_at: Date;
    readonly claimed_at: Date | null;
}

export interface OnboardSecret {
    readonly username: string;
    readonly password: string;
    readonly host: string;
    readonly port: number;
    readonly dbname: string;
}

export function parseOnboardDeviceId(value: unknown): string {
    if (typeof value !== "string" || !ONBOARD_DEVICE_ID_PATTERN.test(value)) {
        throw new ValidationError(
            "deviceId must be a string of 1 to 128 characters "
            + "among letters, digits, ':', '_' and '-'.",
        );
    }
    return value;
}

export function toOnboardRow(raw: OnboardDbRow): OnboardRow {
    return {
        deviceId: raw.device_id,
        status: raw.status as OnboardRow["status"],
        createdAt: raw.created_at.toISOString(),
        claimedAt: raw.claimed_at === null
            ? null
            : raw.claimed_at.toISOString(),
    };
}

/** Parses the Secrets Manager JSON payload holding the RDS credentials. */
export function parseOnboardSecret(raw: string): OnboardSecret {
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw) as unknown;
    } catch {
        throw new Error("Onboard secret is not valid JSON.");
    }
    if (typeof parsed !== "object" || parsed === null) {
        throw new Error("Onboard secret JSON must be an object.");
    }
    const candidate = parsed as Record<string, unknown>;
    if (
        typeof candidate.username !== "string"
        || typeof candidate.password !== "string"
        || typeof candidate.host !== "string"
        || typeof candidate.dbname !== "string"
        || candidate.username.trim().length === 0
        || candidate.password.trim().length === 0
        || candidate.host.trim().length === 0
        || candidate.dbname.trim().length === 0
    ) {
        throw new Error(
            'Onboard secret JSON must contain non-empty string fields '
            + '"username", "password", "host" and "dbname".',
        );
    }
    const port = candidate.port;
    if (
        typeof port !== "number"
        || !Number.isInteger(port)
        || port < 1
        || port > 65_535
    ) {
        throw new Error(
            'Onboard secret JSON field "port" must be an integer '
            + "between 1 and 65535.",
        );
    }
    return {
        username: candidate.username,
        password: candidate.password,
        host: candidate.host,
        port,
        dbname: candidate.dbname,
    };
}

/** Detects PostgreSQL unique_violation (SQLSTATE 23505). */
export function isUniqueViolation(error: unknown): boolean {
    return (
        typeof error === "object"
        && error !== null
        && (error as {code?: unknown}).code === "23505"
    );
}

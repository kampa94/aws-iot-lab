import {ValidationError} from "./validate";

export const MAX_ONBOARD_DEVICE_ID_LENGTH = 128;

/** AWS IoT ThingName: letters, digits, ":", "_" and "-", 1 to 128 characters. */
const ONBOARD_DEVICE_ID_PATTERN = /^[a-zA-Z0-9:_-]{1,128}$/;

/**
 * Creates the onboard_list table when missing; runs at module bootstrap.
 * owner stores the Cognito sub resolved by the API from the owner email;
 * the provisioning hook copies it into device_ownership.
 * Tables deployed before Sprint 3 lack owner: ONBOARD_OWNER_COLUMN_SQL adds
 * the column right after this CREATE, so the bootstrap stays idempotent.
 */
export const ONBOARD_TABLE_SQL =
    "CREATE TABLE IF NOT EXISTS onboard_list ("
    + "device_id TEXT PRIMARY KEY, "
    + "owner TEXT, "
    + "status TEXT NOT NULL DEFAULT 'pending' "
    + "CHECK (status IN ('pending','claimed')), "
    + "created_at TIMESTAMPTZ NOT NULL DEFAULT now(), "
    + "claimed_at TIMESTAMPTZ)";

/** Adds the owner column to tables deployed before Sprint 3; idempotent. */
export const ONBOARD_OWNER_COLUMN_SQL =
    "ALTER TABLE onboard_list ADD COLUMN IF NOT EXISTS owner TEXT";

/**
 * Creates the device_ownership table when missing; runs at store bootstrap.
 * The provisioning hook assumes both this table and onboard_list.owner exist.
 */
export const DEVICE_OWNERSHIP_TABLE_SQL =
    "CREATE TABLE IF NOT EXISTS device_ownership ("
    + "device_id TEXT PRIMARY KEY, "
    + "user_sub TEXT NOT NULL, "
    + "created_at TIMESTAMPTZ NOT NULL DEFAULT now(), "
    + "updated_at TIMESTAMPTZ NOT NULL DEFAULT now())";

/** Ownership provenance; written atomically with each ownership transition. */
export const DEVICE_OWNERSHIP_EVENTS_TABLE_SQL =
    "CREATE TABLE IF NOT EXISTS device_ownership_events ("
    + "event_id BIGSERIAL PRIMARY KEY, "
    + "device_id TEXT NOT NULL, "
    + "owner_sub TEXT NOT NULL, "
    + "action TEXT NOT NULL CHECK (action IN ('claim','release','assign')), "
    + "occurred_at TIMESTAMPTZ NOT NULL DEFAULT now())";

export const INSERT_ONBOARD_SQL =
    "INSERT INTO onboard_list (device_id, owner) VALUES ($1, $2) "
    + "RETURNING device_id, status, owner, created_at, claimed_at";

export const SELECT_ONBOARD_SQL =
    "SELECT device_id, status, owner, created_at, claimed_at "
    + "FROM onboard_list "
    + "ORDER BY created_at DESC, device_id ASC";

export const CLAIM_ONBOARD_SQL =
    "WITH claimed AS ("
    + "UPDATE onboard_list SET owner = $2 "
    + "WHERE device_id = $1 AND status = 'pending' AND owner IS NULL "
    + "RETURNING device_id, status, owner, created_at, claimed_at"
    + "), audit AS ("
    + "INSERT INTO device_ownership_events (device_id, owner_sub, action) "
    + "SELECT device_id, $2, 'claim' FROM claimed "
    + "RETURNING event_id"
    + ") "
    + "SELECT device_id, status, owner, created_at, claimed_at FROM claimed";

/**
 * Takes over an already-claimed row that has no owner, in one statement:
 * the CTE claims the row and the INSERT copies the owner into
 * device_ownership. ON CONFLICT replaces a stale ownership row left by a
 * previous reset, so a reprovisioned device keeps a single ownership row.
 * The trailing SELECT returns the updated row; no row means no takeover.
 */
export const TAKEOVER_ONBOARD_SQL =
    "WITH claimed AS ("
    + "UPDATE onboard_list SET owner = $2 "
    + "WHERE device_id = $1 AND status = 'claimed' AND owner IS NULL "
    + "RETURNING device_id, status, owner, created_at, claimed_at"
    + "), ownership AS ("
    + "INSERT INTO device_ownership (device_id, user_sub) "
    + "SELECT device_id, $2 FROM claimed "
    + "ON CONFLICT (device_id) DO UPDATE "
    + "SET user_sub = EXCLUDED.user_sub, updated_at = now() "
    + "RETURNING device_id"
    + "), audit AS ("
    + "INSERT INTO device_ownership_events (device_id, owner_sub, action) "
    + "SELECT device_id, $2, 'claim' FROM claimed "
    + "WHERE EXISTS (SELECT 1 FROM ownership) "
    + "RETURNING event_id"
    + ") "
    + "SELECT device_id, status, owner, created_at, claimed_at FROM claimed";

/** Rewrites device_ownership for an already owned row; idempotent. */
export const UPSERT_DEVICE_OWNERSHIP_SQL =
    "INSERT INTO device_ownership (device_id, user_sub) VALUES ($1, $2) "
    + "ON CONFLICT (device_id) DO UPDATE SET "
    + "user_sub = EXCLUDED.user_sub, updated_at = now()";

export const SELECT_ONBOARD_DEVICE_SQL =
    "SELECT device_id, status, owner, created_at, claimed_at "
    + "FROM onboard_list WHERE device_id = $1";

/**
 * Releases a claimed row only if its owner is still the one checked before
 * the shadow reset. previous_owner is read through the UPDATE RETURNING
 * clause and feeds the audit row in the same atomic statement.
 */
export const RELEASE_CLAIMED_ONBOARD_SQL =
    "WITH releasable AS ("
    + "SELECT device_id, owner FROM onboard_list "
    + "WHERE device_id = $1 AND status = 'claimed' AND owner = $2 "
    + "FOR UPDATE"
    + "), released AS ("
    + "UPDATE onboard_list AS target SET owner = NULL "
    + "FROM releasable WHERE target.device_id = releasable.device_id "
    + "RETURNING target.device_id, target.status, target.owner, "
    + "target.created_at, target.claimed_at, releasable.owner AS previous_owner"
    + "), ownership AS ("
    + "DELETE FROM device_ownership AS ownership USING released "
    + "WHERE ownership.device_id = released.device_id "
    + "RETURNING ownership.device_id"
    + "), audit AS ("
    + "INSERT INTO device_ownership_events (device_id, owner_sub, action) "
    + "SELECT device_id, previous_owner, 'release' FROM released "
    + "RETURNING event_id"
    + ") "
    + "SELECT device_id, status, owner, created_at, claimed_at FROM released";

/** Cancels a pending reservation and audits its cleared owner atomically. */
export const RELEASE_PENDING_ONBOARD_SQL =
    "WITH releasable AS ("
    + "SELECT device_id, owner FROM onboard_list "
    + "WHERE device_id = $1 AND status = 'pending' AND owner = $2 "
    + "FOR UPDATE"
    + "), released AS ("
    + "UPDATE onboard_list AS target SET owner = NULL "
    + "FROM releasable WHERE target.device_id = releasable.device_id "
    + "RETURNING target.device_id, target.status, target.owner, "
    + "target.created_at, target.claimed_at, releasable.owner AS previous_owner"
    + "), audit AS ("
    + "INSERT INTO device_ownership_events (device_id, owner_sub, action) "
    + "SELECT device_id, previous_owner, 'release' FROM released "
    + "RETURNING event_id"
    + ") "
    + "SELECT device_id, status, owner, created_at, claimed_at FROM released";

export const DELETE_ONBOARD_SQL =
    "DELETE FROM onboard_list WHERE device_id = $1";

export interface OnboardRow {
    readonly deviceId: string;
    readonly status: "pending" | "claimed";
    /** Cognito sub of the owner assigned at onboarding, when present. */
    readonly owner: string | null;
    readonly createdAt: string;
    readonly claimedAt: string | null;
}

export interface OnboardDbRow {
    readonly device_id: string;
    readonly status: string;
    readonly owner: string | null;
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
        owner: raw.owner ?? null,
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

export const OWNERSHIP_STORE = Symbol("OWNERSHIP_STORE");

/** Postgres is unreachable or the secret is missing: HTTP layer answers 503. */
export class OwnershipStoreError extends Error {
    public readonly code = "OWNERSHIP_UNAVAILABLE";

    public constructor(message: string) {
        super(message);
        this.name = "OwnershipStoreError";
    }
}

export const SELECT_OWNERSHIP_SQL =
    "SELECT user_sub FROM device_ownership WHERE device_id = $1";

export const UPSERT_OWNERSHIP_SQL =
    "WITH ownership AS ("
    + "INSERT INTO device_ownership (device_id, user_sub) VALUES ($1, $2) "
    + "ON CONFLICT (device_id) DO UPDATE SET "
    + "user_sub = EXCLUDED.user_sub, updated_at = now() "
    + "WHERE device_ownership.user_sub IS DISTINCT FROM EXCLUDED.user_sub "
    + "RETURNING device_id, user_sub"
    + "), audit AS ("
    + "INSERT INTO device_ownership_events (device_id, owner_sub, action) "
    + "SELECT device_id, user_sub, 'assign' FROM ownership "
    + "RETURNING event_id"
    + ") "
    + "SELECT device_id FROM ownership";

export const LIST_OWNED_DEVICES_SQL =
    "SELECT device_id FROM device_ownership WHERE user_sub = $1 "
    + "ORDER BY device_id ASC";

/**
 * device_ownership maps a device to the Cognito sub of its owner; the
 * table is created at backend bootstrap (DEVICE_OWNERSHIP_TABLE_SQL in
 * backend/src/lib/onboard.ts) and upserted either by the provisioning
 * hook or by the admin owner API.
 */
export interface OwnershipStore {
    getOwner(deviceId: string): Promise<string | undefined>;
    setOwner(deviceId: string, userSub: string): Promise<void>;
    listOwnedDevices(userSub: string): Promise<string[]>;
}

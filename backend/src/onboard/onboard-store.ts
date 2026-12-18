import type {OnboardRow} from "../lib/onboard";

export const ONBOARD_STORE = Symbol("ONBOARD_STORE");

/** Postgres is unreachable or the secret is missing: HTTP layer answers 503. */
export class OnboardStoreError extends Error {
    public readonly code = "ONBOARD_UNAVAILABLE";

    public constructor(message: string) {
        super(message);
        this.name = "OnboardStoreError";
    }
}

/** The device is already on the onboard list: HTTP layer answers 409. */
export class OnboardConflictError extends Error {
    public readonly code = "ONBOARD_CONFLICT";

    public constructor(message: string) {
        super(message);
        this.name = "OnboardConflictError";
    }
}

export interface OnboardStore {
    insert(deviceId: string, owner: string | null): Promise<OnboardRow>;
    list(): Promise<OnboardRow[]>;
    remove(deviceId: string): Promise<boolean>;
    /**
     * Claims a pending row for userSub, or takes over a claimed row without
     * owner (owner + device_ownership in one statement). Returns the current
     * row when the claim cannot be performed. Undefined means the device is
     * not listed.
     */
    claim(deviceId: string, userSub: string): Promise<OnboardRow | undefined>;
    /**
     * Rewrites the device_ownership row of deviceId to userSub, replacing a
     * missing or stale owner left by a previous reset; idempotent.
     */
    linkOwnership(deviceId: string, userSub: string): Promise<void>;
}

import type {OnboardRow} from "../lib/onboard";

export const ONBOARD_STORE = Symbol("ONBOARD_STORE");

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

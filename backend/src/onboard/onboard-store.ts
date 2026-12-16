import type {OnboardRow} from "../lib/onboard";

export const ONBOARD_STORE = Symbol("ONBOARD_STORE");

export interface OnboardStore {
    insert(deviceId: string, owner: string | null): Promise<OnboardRow>;
    list(): Promise<OnboardRow[]>;
    remove(deviceId: string): Promise<boolean>;
    /**
     * Claims a pending row for userSub, or returns the current row when the
     * claim cannot be performed. Undefined means the device is not listed.
     */
    claim(deviceId: string, userSub: string): Promise<OnboardRow | undefined>;
}

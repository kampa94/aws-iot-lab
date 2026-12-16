import type {OnboardRow} from "../lib/onboard";

export const ONBOARD_STORE = Symbol("ONBOARD_STORE");

export interface OnboardStore {
    insert(deviceId: string, owner: string | null): Promise<OnboardRow>;
    list(): Promise<OnboardRow[]>;
    remove(deviceId: string): Promise<boolean>;
}

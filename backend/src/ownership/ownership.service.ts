import {BadRequestException, Inject, Injectable,} from "@nestjs/common";

import {parseDeviceId, ValidationError} from "../lib/validate";
import {OWNERSHIP_STORE, type OwnershipStore,} from "./ownership-store";

export interface DeviceOwner {
    readonly deviceId: string;
    readonly owner: string;
}

@Injectable()
export class OwnershipService {
    public constructor(
        @Inject(OWNERSHIP_STORE) private readonly store: OwnershipStore,
    ) {
    }

    public async getOwner(deviceIdValue: unknown): Promise<string | undefined> {
        return this.store.getOwner(this.parseDeviceId(deviceIdValue));
    }

    /** Upsert: a device has one owner; admins can assign or reassign it. */
    public async setOwner(
        deviceIdValue: unknown,
        userSubValue: unknown,
    ): Promise<DeviceOwner> {
        const deviceId = this.parseDeviceId(deviceIdValue);
        const userSub = this.parseUserSub(userSubValue);
        await this.store.setOwner(deviceId, userSub);
        return {deviceId, owner: userSub};
    }

    public async listOwnedDevices(userSubValue: unknown): Promise<string[]> {
        return this.store.listOwnedDevices(this.parseUserSub(userSubValue));
    }

    private parseDeviceId(deviceIdValue: unknown): string {
        try {
            return parseDeviceId(deviceIdValue);
        } catch (error: unknown) {
            if (error instanceof ValidationError) {
                throw new BadRequestException(error.message);
            }
            throw error;
        }
    }

    private parseUserSub(userSubValue: unknown): string {
        if (typeof userSubValue !== "string" || userSubValue.trim().length === 0) {
            throw new BadRequestException("userSub must be a non-empty string.");
        }
        return userSubValue.trim();
    }
}

import {
    BadRequestException,
    Inject,
    Injectable,
    ServiceUnavailableException,
} from "@nestjs/common";

import {validateRequest} from "../lib/http-validation";
import {parseDeviceId} from "../lib/validate";
import {
    OWNERSHIP_STORE,
    type OwnershipStore,
    OwnershipStoreError,
} from "./ownership-store";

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
        const deviceId = validateRequest(() => parseDeviceId(deviceIdValue));
        return this.call(() => this.store.getOwner(deviceId));
    }

    /** Upsert: a device has one owner; admins can assign or reassign it. */
    public async setOwner(
        deviceIdValue: unknown,
        userSubValue: unknown,
    ): Promise<DeviceOwner> {
        const deviceId = validateRequest(() => parseDeviceId(deviceIdValue));
        const userSub = this.parseUserSub(userSubValue);
        await this.call(() => this.store.setOwner(deviceId, userSub));
        return {deviceId, owner: userSub};
    }

    public async listOwnedDevices(userSubValue: unknown): Promise<string[]> {
        const userSub = this.parseUserSub(userSubValue);
        return this.call(() => this.store.listOwnedDevices(userSub));
    }

    private parseUserSub(userSubValue: unknown): string {
        if (typeof userSubValue !== "string" || userSubValue.trim().length === 0) {
            throw new BadRequestException("userSub must be a non-empty string.");
        }
        return userSubValue.trim();
    }

    private async call<Value>(operation: () => Promise<Value>): Promise<Value> {
        try {
            return await operation();
        } catch (error: unknown) {
            return this.translate(error);
        }
    }

    /** Single translation point from the ownership store errors to HTTP. */
    private translate(error: unknown): never {
        if (error instanceof OwnershipStoreError) {
            throw new ServiceUnavailableException(error.message);
        }
        throw error;
    }
}

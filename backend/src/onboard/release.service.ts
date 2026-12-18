import {
    ForbiddenException,
    Inject,
    Injectable,
    NotFoundException,
    ServiceUnavailableException,
} from "@nestjs/common";

import type {AuthUser} from "../auth/request-user";
import {errorMessage} from "../lib/errors";
import {validateRequest} from "../lib/http-validation";
import {parseOnboardDeviceId, type OnboardRow} from "../lib/onboard";
import {
    SHADOW_DATA_CLIENT,
    type ShadowDataClient,
} from "../shadow/shadow-data.client";
import {
    ONBOARD_STORE,
    OnboardStoreError,
    type OnboardStore,
} from "./onboard-store";

@Injectable()
export class ReleaseService {
    public constructor(
        @Inject(ONBOARD_STORE) private readonly store: OnboardStore,
        @Inject(SHADOW_DATA_CLIENT) private readonly shadow: ShadowDataClient,
    ) {
    }

    /**
     * Admins release any owned row. Users release their own claimed machine or
     * pending reservation; the service enforces this because reservations do
     * not have a device_ownership row for DeviceOwnershipGuard to read.
     */
    public async release(
        deviceIdValue: unknown,
        user: AuthUser,
    ): Promise<OnboardRow> {
        const deviceId = validateRequest(() => parseOnboardDeviceId(deviceIdValue));
        const row = await this.call(() => this.store.get(deviceId));
        if (row === undefined) {
            throw new NotFoundException("Device not in the onboard list.");
        }
        if (row.owner === null) {
            return row;
        }
        const admin = user.groups.includes("admins");
        if (!admin && row.owner !== user.sub) {
            throw new ForbiddenException(
                "The current user does not own the requested device.",
            );
        }
        const clearedOwner = row.owner;
        if (row.status === "claimed") {
            await this.resetShadow(deviceId);
        }
        // A transaction failure here leaves the machine reset but still owned.
        // This rare residual case is accepted; a retry completes the release.
        const released = await this.call(
            () => this.store.release(deviceId, clearedOwner, row.status),
        );
        if (released !== undefined) {
            return released;
        }
        return this.afterConcurrentChange(deviceId, user, admin);
    }

    private async resetShadow(deviceId: string): Promise<void> {
        try {
            await this.shadow.updateShadow(deviceId, {reset: true});
        } catch (error: unknown) {
            throw new ServiceUnavailableException(errorMessage(error));
        }
    }

    /** Maps a lost race without overwriting the newer ownership state. */
    private async afterConcurrentChange(
        deviceId: string,
        user: AuthUser,
        admin: boolean,
    ): Promise<OnboardRow> {
        const current = await this.call(() => this.store.get(deviceId));
        if (current === undefined) {
            throw new NotFoundException("Device not in the onboard list.");
        }
        if (current.owner === null) {
            return current;
        }
        if (!admin && current.owner !== user.sub) {
            throw new ForbiddenException(
                "The current user does not own the requested device.",
            );
        }
        throw new ServiceUnavailableException(
            "Device release did not complete because the onboard row changed concurrently.",
        );
    }

    private async call<Value>(operation: () => Promise<Value>): Promise<Value> {
        try {
            return await operation();
        } catch (error: unknown) {
            if (error instanceof OnboardStoreError) {
                throw new ServiceUnavailableException(error.message);
            }
            throw error;
        }
    }
}

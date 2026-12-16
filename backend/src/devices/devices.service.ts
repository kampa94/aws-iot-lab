import {Inject, Injectable, ServiceUnavailableException,} from "@nestjs/common";

import type {AuthUser} from "../auth/request-user";
import {OwnershipService} from "../ownership/ownership.service";
import {
    type DeviceSummaryEntry,
    type DevicesClient,
    DevicesError,
    DEVICES_CLIENT,
} from "./devices.client";

export interface DeviceList {
    readonly items: DeviceSummaryEntry[];
}

@Injectable()
export class DevicesService {
    public constructor(
        @Inject(DEVICES_CLIENT) private readonly devices: DevicesClient,
        private readonly ownership: OwnershipService,
    ) {
    }

    /**
     * Admins see every device; users only the devices with a
     * device_ownership row whose user_sub matches their Cognito sub.
     */
    public async list(user: AuthUser): Promise<DeviceList> {
        let entries: DeviceSummaryEntry[];
        try {
            entries = await this.devices.list();
        } catch (error: unknown) {
            if (error instanceof DevicesError) {
                throw new ServiceUnavailableException(error.message);
            }
            throw error;
        }
        if (!user.groups.includes("admins")) {
            const owned = new Set(await this.ownership.listOwnedDevices(user.sub));
            entries = entries.filter((entry) => owned.has(entry.deviceId));
        }
        const items = [...entries].sort(
            (left, right) =>
                left.deviceId < right.deviceId
                    ? -1
                    : left.deviceId > right.deviceId
                        ? 1
                        : 0,
        );
        return {items};
    }
}

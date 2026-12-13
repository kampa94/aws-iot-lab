import {Inject, Injectable, ServiceUnavailableException,} from "@nestjs/common";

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
    ) {
    }

    public async list(): Promise<DeviceList> {
        let entries: DeviceSummaryEntry[];
        try {
            entries = await this.devices.list();
        } catch (error: unknown) {
            if (error instanceof DevicesError) {
                throw new ServiceUnavailableException(error.message);
            }
            throw error;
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

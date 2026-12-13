import {IoTClient, ListThingsCommand} from "@aws-sdk/client-iot";
import {Inject, Injectable, Logger} from "@nestjs/common";

import {BACKEND_CONFIGURATION, BackendConfiguration,} from "../config/configuration";

/** Normalized thing entry returned to the API layer. */
export interface DeviceSummaryEntry {
    readonly deviceId: string;
    readonly thingTypeName?: string | null;
}

/** IoT control plane is unreachable or not permitted. */
export class DevicesError extends Error {
    public readonly code = "DEVICES_UNAVAILABLE";

    public constructor(message: string) {
        super(message);
        this.name = "DevicesError";
    }
}

export interface DevicesClient {
    list(): Promise<DeviceSummaryEntry[]>;
}

export const DEVICES_CLIENT = Symbol("DEVICES_CLIENT");

@Injectable()
export class IotDevicesClient implements DevicesClient {
    private readonly logger = new Logger(IotDevicesClient.name);
    private readonly client: IoTClient;

    public constructor(
        @Inject(BACKEND_CONFIGURATION) configuration: BackendConfiguration,
    ) {
        this.client = new IoTClient({region: configuration.region});
    }

    public async list(): Promise<DeviceSummaryEntry[]> {
        const items: DeviceSummaryEntry[] = [];
        try {
            let nextToken: string | undefined;
            do {
                const output = await this.client.send(
                    new ListThingsCommand(
                        nextToken === undefined ? {} : {nextToken},
                    ),
                );
                for (const thing of output.things ?? []) {
                    if (
                        thing.thingName === undefined
                        || thing.thingName.length === 0
                    ) {
                        continue;
                    }
                    items.push({
                        deviceId: thing.thingName,
                        thingTypeName: thing.thingTypeName ?? null,
                    });
                }
                nextToken = output.nextToken;
            } while (nextToken !== undefined);
            return items;
        } catch (error: unknown) {
            const name = error instanceof Error ? error.name : "UnknownError";
            const message =
                error instanceof Error
                    ? error.message
                    : "A non-error value was thrown.";
            this.logger.error(`IoT ListThings failed (${name}): ${message}`);
            throw new DevicesError(
                "Devices list is unavailable: IoT ListThings failed.",
            );
        }
    }
}

import {
    GetThingShadowCommand,
    IoTDataPlaneClient,
    ResourceNotFoundException,
    UpdateThingShadowCommand,
} from "@aws-sdk/client-iot-data-plane";
import {Inject, Injectable, Logger,} from "@nestjs/common";

import {BACKEND_CONFIGURATION, BackendConfiguration,} from "../config/configuration";

/** Normalized classic-shadow view returned to the API layer. */
export interface ShadowView {
    readonly desired: Readonly<Record<string, unknown>> | null;
    readonly reported: Readonly<Record<string, unknown>> | null;
    readonly version: number | null;
    readonly timestamp: number | null;
}

/** IoT data plane is unreachable or not configured. */
export class ShadowError extends Error {
    public readonly code = "SHADOW_UNAVAILABLE";

    public constructor(message: string) {
        super(message);
        this.name = "ShadowError";
    }
}

/** The thing exists but has no shadow document yet. */
export class ShadowNotFoundError extends Error {
    public readonly code = "SHADOW_NOT_FOUND";

    public constructor(message: string) {
        super(message);
        this.name = "ShadowNotFoundError";
    }
}

export interface ShadowDataClient {
    getShadow(thingName: string): Promise<ShadowView>;
    updateShadow(thingName: string, desired: object): Promise<ShadowView>;
}

export const SHADOW_DATA_CLIENT = Symbol("SHADOW_DATA_CLIENT");

/** The data-plane SDK rejects bare hostnames: default to https. */
function dataPlaneEndpoint(endpoint: string): string {
    return /^[a-z][a-z0-9+.-]*:\/\//i.test(endpoint)
        ? endpoint
        : `https://${endpoint}`;
}

function shadowViewFrom(raw: unknown): ShadowView {
    if (typeof raw !== "object" || raw === null) {
        throw new ShadowError("Device shadow payload is not an object.");
    }
    const document = raw as {
        state?: unknown;
        version?: unknown;
        timestamp?: unknown;
    };
    const state =
        typeof document.state === "object" && document.state !== null
            ? document.state as {desired?: unknown, reported?: unknown}
            : {};
    return {
        desired:
            typeof state.desired === "object" && state.desired !== null
                ? state.desired as Readonly<Record<string, unknown>>
                : null,
        reported:
            typeof state.reported === "object" && state.reported !== null
                ? state.reported as Readonly<Record<string, unknown>>
                : null,
        version: typeof document.version === "number" ? document.version : null,
        timestamp: typeof document.timestamp === "number"
            ? document.timestamp
            : null,
    };
}

function parseShadowPayload(payload: Uint8Array | undefined): ShadowView {
    if (payload === undefined || payload.byteLength === 0) {
        throw new ShadowError("Device shadow response has an empty payload.");
    }
    let raw: unknown;
    try {
        raw = JSON.parse(Buffer.from(payload).toString("utf8")) as unknown;
    } catch {
        throw new ShadowError("Device shadow response is not valid JSON.");
    }
    return shadowViewFrom(raw);
}

/**
 * Thin AWS IoT data-plane wrapper. Without IOT_DATA_ENDPOINT every
 * call fails closed with ShadowError, mirroring the ADMIN_KEY guard.
 */
@Injectable()
export class AwsShadowDataClient implements ShadowDataClient {
    private readonly logger = new Logger(AwsShadowDataClient.name);
    private readonly client: IoTDataPlaneClient | undefined;

    public constructor(
        @Inject(BACKEND_CONFIGURATION) configuration: BackendConfiguration,
    ) {
        this.client = configuration.iotDataEndpoint === undefined
            ? undefined
            : new IoTDataPlaneClient({
                region: configuration.region,
                endpoint: dataPlaneEndpoint(configuration.iotDataEndpoint),
            });
    }

    public async getShadow(thingName: string): Promise<ShadowView> {
        const client = this.requireClient();
        return this.fetch("GetThingShadow", thingName, async () => {
            const output = await client.send(
                new GetThingShadowCommand({thingName}),
            );
            return output.payload;
        });
    }

    public async updateShadow(
        thingName: string,
        desired: object,
    ): Promise<ShadowView> {
        const client = this.requireClient();
        return this.fetch("UpdateThingShadow", thingName, async () => {
            const output = await client.send(
                new UpdateThingShadowCommand({
                    thingName,
                    payload: Buffer.from(
                        JSON.stringify({state: {desired}}),
                        "utf8",
                    ),
                }),
            );
            return output.payload;
        });
    }

    private requireClient(): IoTDataPlaneClient {
        if (this.client === undefined) {
            throw new ShadowError(
                "Device shadow API is disabled: IOT_DATA_ENDPOINT is not configured.",
            );
        }
        return this.client;
    }

    private async fetch(
        operation: string,
        thingName: string,
        send: () => Promise<Uint8Array | undefined>,
    ): Promise<ShadowView> {
        try {
            const payload = await send();
            return parseShadowPayload(payload);
        } catch (error: unknown) {
            if (error instanceof ResourceNotFoundException) {
                throw new ShadowNotFoundError(
                    `No shadow found for device "${thingName}".`,
                );
            }
            const name = error instanceof Error ? error.name : "UnknownError";
            const message =
                error instanceof Error
                    ? error.message
                    : "A non-error value was thrown.";
            this.logger.error(
                `IoT data plane ${operation} failed (${name}): ${message}`,
            );
            throw new ShadowError(
                `Device shadow is unavailable: IoT data plane ${operation} failed.`,
            );
        }
    }
}

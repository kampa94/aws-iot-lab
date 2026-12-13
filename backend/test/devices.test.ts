import assert from "node:assert/strict";
import {test} from "node:test";

import {ListThingsCommand} from "@aws-sdk/client-iot";
import {
    type ExecutionContext,
    Logger,
    ServiceUnavailableException,
    UnauthorizedException,
} from "@nestjs/common";

import {AdminKeyGuard} from "../src/auth/admin-key.guard";
import type {BackendConfiguration} from "../src/config/configuration";
import {
    type DeviceSummaryEntry,
    type DevicesClient,
    DevicesError,
    IotDevicesClient,
} from "../src/devices/devices.client";
import {DevicesService} from "../src/devices/devices.service";

Logger.overrideLogger(false);

const baseConfiguration: BackendConfiguration = Object.freeze({
    region: "eu-west-1",
    telemetryTable: "nexpressed-telemetry",
    port: 3000,
    adminKey: "test-admin-key",
});

const disabledConfiguration: BackendConfiguration = Object.freeze({
    region: "eu-west-1",
    telemetryTable: "nexpressed-telemetry",
    port: 3000,
});

class FakeDevicesClient implements DevicesClient {
    public constructor(
        private readonly behavior: () => Promise<DeviceSummaryEntry[]>,
    ) {
    }

    public async list(): Promise<DeviceSummaryEntry[]> {
        return this.behavior();
    }
}

interface ListThingsPage {
    readonly things?: Array<{
        thingName?: string;
        thingTypeName?: string;
    }>;
    readonly nextToken?: string;
}

/** Replaces the real SDK client send with a scripted page sequence. */
function stubListThings(
    client: IotDevicesClient,
    pages: readonly ListThingsPage[],
): ListThingsCommand[] {
    const commands: ListThingsCommand[] = [];
    const pending = [...pages];
    const internal = client as unknown as {
        client: {
            send: (command: ListThingsCommand) => Promise<ListThingsPage>;
        };
    };
    internal.client.send = async (command) => {
        commands.push(command);
        const page = pending.shift();
        assert.ok(page !== undefined, "unexpected extra ListThings call");
        return page;
    };
    return commands;
}

function guardContext(header: string | undefined): ExecutionContext {
    const request = {
        header: () => header,
    };
    const context = {
        switchToHttp: () => ({getRequest: () => request}),
    };
    return context as unknown as ExecutionContext;
}

test("DevicesController admin guard answers 503 without ADMIN_KEY and 401 on wrong key", () => {
    const disabled = new AdminKeyGuard(disabledConfiguration);
    assert.throws(
        () => disabled.canActivate(guardContext("anything")),
        (error: unknown) =>
            error instanceof ServiceUnavailableException
            && /ADMIN_KEY/.test(error.message),
    );

    const guard = new AdminKeyGuard(baseConfiguration);
    assert.throws(
        () => guard.canActivate(guardContext(undefined)),
        UnauthorizedException,
    );
    assert.throws(
        () => guard.canActivate(guardContext("wrong-key")),
        UnauthorizedException,
    );
    assert.equal(guard.canActivate(guardContext("test-admin-key")), true);
});

test("IotDevicesClient aggregates ListThings pages following nextToken", async () => {
    const client = new IotDevicesClient(baseConfiguration);
    const commands = stubListThings(client, [
        {
            things: [
                {thingName: "device-002", thingTypeName: "coffee-machine"},
                {thingName: ""},
                {},
            ],
            nextToken: "t1",
        },
        {
            things: [{thingName: "device-001"}],
        },
    ]);

    assert.deepEqual(await client.list(), [
        {deviceId: "device-002", thingTypeName: "coffee-machine"},
        {deviceId: "device-001", thingTypeName: null},
    ]);
    assert.equal(commands.length, 2);
    assert.equal(commands[0]?.input.nextToken, undefined);
    assert.equal(commands[1]?.input.nextToken, "t1");
});

test("DevicesService maps things and sorts by deviceId ascending", async () => {
    const service = new DevicesService(
        new FakeDevicesClient(async () => [
            {deviceId: "device-003", thingTypeName: "coffee-machine"},
            {deviceId: "device-001", thingTypeName: null},
            {deviceId: "device-002"},
        ]),
    );
    assert.deepEqual(await service.list(), {
        items: [
            {deviceId: "device-001", thingTypeName: null},
            {deviceId: "device-002"},
            {deviceId: "device-003", thingTypeName: "coffee-machine"},
        ],
    });
});

test("DevicesService returns an empty items array when no thing exists", async () => {
    const service = new DevicesService(
        new FakeDevicesClient(async () => []),
    );
    assert.deepEqual(await service.list(), {items: []});
});

test("DevicesService maps client failures to 503", async () => {
    const service = new DevicesService(
        new FakeDevicesClient(async () => {
            throw new DevicesError(
                "Devices list is unavailable: IoT ListThings failed.",
            );
        }),
    );
    await assert.rejects(
        () => service.list(),
        (error: unknown) =>
            error instanceof ServiceUnavailableException
            && error.message
                === "Devices list is unavailable: IoT ListThings failed.",
    );
});

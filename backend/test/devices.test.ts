import assert from "node:assert/strict";
import {test} from "node:test";

import {ListThingsCommand} from "@aws-sdk/client-iot";
import {
    type ExecutionContext,
    Logger,
    ServiceUnavailableException,
    UnauthorizedException,
} from "@nestjs/common";

import {JwtAuthGuard, type JwtVerifierLike,} from "../src/auth/jwt-auth.guard";
import type {AuthUser} from "../src/auth/request-user";
import type {BackendConfiguration, CognitoConfiguration,} from "../src/config/configuration";
import {
    type DeviceSummaryEntry,
    type DevicesClient,
    DevicesError,
    IotDevicesClient,
} from "../src/devices/devices.client";
import {DevicesService} from "../src/devices/devices.service";
import type {OwnershipStore} from "../src/ownership/ownership-store";
import {OwnershipService} from "../src/ownership/ownership.service";

Logger.overrideLogger(false);

const cognito: CognitoConfiguration = Object.freeze({
    userPoolId: "eu-west-1_TEST",
    clientId: "test-client",
});

const baseConfiguration: BackendConfiguration = Object.freeze({
    region: "eu-west-1",
    telemetryTable: "nexpressed-telemetry",
    port: 3000,
    cognito,
});

const disabledConfiguration: BackendConfiguration = Object.freeze({
    region: "eu-west-1",
    telemetryTable: "nexpressed-telemetry",
    port: 3000,
});

interface JwtRequest {
    headers: {authorization?: string};
    user?: AuthUser;
}

function jwtContext(authorization: string | undefined): {
    request: JwtRequest;
    context: ExecutionContext;
} {
    const request: JwtRequest = {headers: {}};
    if (authorization !== undefined) {
        request.headers.authorization = authorization;
    }
    const context = {
        switchToHttp: () => ({getRequest: () => request}),
    };
    return {request, context: context as unknown as ExecutionContext};
}

/** Replaces the aws-jwt-verify verifier with a scripted one. */
class FakeJwtAuthGuard extends JwtAuthGuard {
    public constructor(
        configuration: BackendConfiguration,
        private readonly behavior: (idToken: string) => Promise<unknown>,
    ) {
        super(configuration);
    }

    protected override createVerifier(): JwtVerifierLike {
        return {verify: (idToken) => this.behavior(idToken)};
    }
}

const validIdToken = "valid-id-token";
const sub = "9d0c0f16-8e9a-4f2d-a1b2-c3d4e5f60718";

test("JwtAuthGuard answers 503 without Cognito config and 401 on a bad token", async () => {
    const disabled = new FakeJwtAuthGuard(
        disabledConfiguration,
        async () => ({}),
    );
    const disabledContext = jwtContext(`Bearer ${validIdToken}`);
    await assert.rejects(
        () => disabled.canActivate(disabledContext.context),
        (error: unknown) =>
            error instanceof ServiceUnavailableException
            && /COGNITO/.test(error.message),
    );

    const guard = new FakeJwtAuthGuard(baseConfiguration, async () => ({
        sub,
        email: "owner@example.com",
        "cognito:groups": ["users"],
    }));
    for (const header of [
        undefined,
        "wrong-token",
        "Basic dXNlcjpwYXNz",
        "Bearer ",
    ]) {
        const {context} = jwtContext(header);
        await assert.rejects(
            () => guard.canActivate(context),
            UnauthorizedException,
        );
    }

    const rejecting = new FakeJwtAuthGuard(
        baseConfiguration,
        async () => {
            throw new Error("jwks failure");
        },
    );
    const rejectingContext = jwtContext(`Bearer expired`);
    await assert.rejects(
        () => rejecting.canActivate(rejectingContext.context),
        (error: unknown) =>
            error instanceof UnauthorizedException
            && /expired/.test(error.message),
    );
});

test("JwtAuthGuard attaches the Cognito claims as request.user", async () => {
    const {request, context} = jwtContext(`Bearer ${validIdToken}`);
    const guard = new FakeJwtAuthGuard(
        baseConfiguration,
        async (idToken) =>
            idToken === validIdToken
                ? {sub, email: "owner@example.com", "cognito:groups": ["users"]}
                : {sub: "someone-else", "cognito:groups": "not-an-array"},
    );

    assert.equal(await guard.canActivate(context), true);
    assert.deepEqual(request.user, {
        sub,
        email: "owner@example.com",
        groups: ["users"],
    });

    const claimsless = jwtContext("Bearer other");
    const claimslessGuard = new FakeJwtAuthGuard(
        baseConfiguration,
        async () => ({email: "no-sub@example.com"}),
    );
    await assert.rejects(
        () => claimslessGuard.canActivate(claimsless.context),
        UnauthorizedException,
    );
    assert.equal(claimsless.request.user, undefined);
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

function stubOwnershipStore(overrides: Partial<OwnershipStore>): OwnershipStore {
    return {
        getOwner: async () => undefined,
        setOwner: async () => undefined,
        listOwnedDevices: async () => [],
        ...overrides,
    };
}

function devicesService(
    entries: DeviceSummaryEntry[],
    ownedDevices: string[],
): DevicesService {
    return new DevicesService(
        new FakeDevicesClient(async () => entries),
        new OwnershipService(
            stubOwnershipStore({
                listOwnedDevices: async () => ownedDevices,
            }),
        ),
    );
}

const admin: AuthUser = {
    sub,
    email: "admin@example.com",
    groups: ["admins"],
};

const owner: AuthUser = {
    sub,
    email: "owner@example.com",
    groups: ["users"],
};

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

test("DevicesService lists every device for an admin", async () => {
    const service = devicesService(
        [
            {deviceId: "device-003", thingTypeName: "coffee-machine"},
            {deviceId: "device-001", thingTypeName: null},
            {deviceId: "device-002"},
        ],
        ["device-001"],
    );
    assert.deepEqual(await service.list(admin), {
        items: [
            {deviceId: "device-001", thingTypeName: null},
            {deviceId: "device-002"},
            {deviceId: "device-003", thingTypeName: "coffee-machine"},
        ],
    });
});

test("DevicesService filters the list to the owned devices for a user", async () => {
    const service = devicesService(
        [
            {deviceId: "device-003", thingTypeName: "coffee-machine"},
            {deviceId: "device-001", thingTypeName: null},
            {deviceId: "device-002"},
        ],
        ["device-001", "device-002"],
    );
    assert.deepEqual(await service.list(owner), {
        items: [
            {deviceId: "device-001", thingTypeName: null},
            {deviceId: "device-002"},
        ],
    });
});

test("DevicesService returns an empty items array when the user owns no device", async () => {
    const service = devicesService(
        [{deviceId: "device-001", thingTypeName: null}],
        [],
    );
    assert.deepEqual(await service.list(owner), {items: []});
});

test("DevicesService maps client failures to 503", async () => {
    const service = new DevicesService(
        new FakeDevicesClient(async () => {
            throw new DevicesError(
                "Devices list is unavailable: IoT ListThings failed.",
            );
        }),
        new OwnershipService(stubOwnershipStore({})),
    );
    await assert.rejects(
        () => service.list(admin),
        (error: unknown) =>
            error instanceof ServiceUnavailableException
            && error.message
                === "Devices list is unavailable: IoT ListThings failed.",
    );
});

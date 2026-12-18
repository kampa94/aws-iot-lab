import assert from "node:assert/strict";
import {test} from "node:test";

import {
    BadRequestException,
    type ExecutionContext,
    ForbiddenException,
    Logger,
    ServiceUnavailableException,
    UnauthorizedException,
} from "@nestjs/common";

import type {AuthUser} from "../src/auth/request-user";
import type {BackendConfiguration} from "../src/config/configuration";
import {
    DEVICE_OWNERSHIP_EVENTS_TABLE_SQL,
    DEVICE_OWNERSHIP_TABLE_SQL,
    type OnboardSecret,
} from "../src/lib/onboard";
import {DeviceOwnershipGuard} from "../src/ownership/ownership.guard";
import type {OwnershipStore} from "../src/ownership/ownership-store";
import {
    LIST_OWNED_DEVICES_SQL,
    OwnershipStoreError,
    SELECT_OWNERSHIP_SQL,
    UPSERT_OWNERSHIP_SQL,
} from "../src/ownership/ownership-store";
import {PgOwnershipStore} from "../src/ownership/pg-ownership-store";
import {OwnershipService} from "../src/ownership/ownership.service";
import {
    PgPoolService,
    type PgPoolLike,
    type PgQueryResultLike,
} from "../src/db/pg-pool.service";

Logger.overrideLogger(false);

const ownerSub = "9d0c0f16-8e9a-4f2d-a1b2-c3d4e5f60718";
const otherSub = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";

const cognitoConfiguration = Object.freeze({
    userPoolId: "eu-west-1_TEST",
    clientId: "test-client",
});

const baseConfiguration: BackendConfiguration = Object.freeze({
    region: "eu-west-1",
    telemetryTable: "nexpressed-telemetry",
    port: 3000,
    cognito: cognitoConfiguration,
    onboardSecretArn:
        "arn:aws:secretsmanager:eu-west-1:000000000000:secret:onboard-db",
});

const secret: OnboardSecret = {
    username: "onboard",
    password: "p@ss:word",
    host: "onboard-db.example.com",
    port: 5432,
    dbname: "onboard",
};

interface RecordedQuery {
    readonly sql: string;
    readonly values?: unknown[];
}

function stubOwnershipStore(overrides: Partial<OwnershipStore>): OwnershipStore {
    return {
        getOwner: async () => undefined,
        setOwner: async () => undefined,
        listOwnedDevices: async () => [],
        ...overrides,
    };
}

test("OwnershipService validates ids and subs, then delegates to the store", async () => {
    const calls: {deviceId: string, userSub: string}[] = [];
    const service = new OwnershipService(
        stubOwnershipStore({
            getOwner: async (deviceId: string) =>
                deviceId === "device-001" ? ownerSub : undefined,
            setOwner: async (deviceId: string, userSub: string) => {
                calls.push({deviceId, userSub});
            },
            listOwnedDevices: async (userSub: string) =>
                userSub === ownerSub ? ["device-001", "device-002"] : [],
        }),
    );

    assert.equal(await service.getOwner("device-001"), ownerSub);
    assert.equal(await service.getOwner("device-002"), undefined);
    assert.deepEqual(
        await service.setOwner("device-001", otherSub),
        {deviceId: "device-001", owner: otherSub},
    );
    assert.deepEqual(calls, [{deviceId: "device-001", userSub: otherSub}]);
    assert.deepEqual(await service.listOwnedDevices(ownerSub), [
        "device-001",
        "device-002",
    ]);

    for (const invalid of [undefined, 42, "", "   "]) {
        await assert.rejects(() => service.getOwner(invalid), BadRequestException);
        await assert.rejects(
            () => service.setOwner(invalid, ownerSub),
            BadRequestException,
        );
        await assert.rejects(
            () => service.setOwner("device-001", invalid),
            BadRequestException,
        );
        await assert.rejects(
            () => service.listOwnedDevices(invalid),
            BadRequestException,
        );
    }
});

test("OwnershipService maps store failures to 503", async () => {
    const service = new OwnershipService(
        stubOwnershipStore({
            getOwner: async () => {
                throw new OwnershipStoreError(
                    "Ownership storage is unavailable: Postgres select failed.",
                );
            },
        }),
    );
    await assert.rejects(
        () => service.getOwner("device-001"),
        (error: unknown) =>
            error instanceof ServiceUnavailableException
            && error.message
                === "Ownership storage is unavailable: Postgres select failed.",
    );
});

function ownershipContext(
    user: AuthUser | undefined,
    deviceId: unknown,
): ExecutionContext {
    const request: {params?: {deviceId?: unknown}, user?: AuthUser} =
        user === undefined
            ? {params: {deviceId}}
            : {params: {deviceId}, user};
    const context = {
        switchToHttp: () => ({getRequest: () => request}),
    };
    return context as unknown as ExecutionContext;
}

const admin: AuthUser = {
    sub: otherSub,
    email: "admin@example.com",
    groups: ["admins"],
};

const owner: AuthUser = {
    sub: ownerSub,
    email: "owner@example.com",
    groups: ["users"],
};

const stranger: AuthUser = {
    sub: otherSub,
    email: "stranger@example.com",
    groups: ["users"],
};

test("DeviceOwnershipGuard lets admins pass without touching the store", async () => {
    let queries = 0;
    const guard = new DeviceOwnershipGuard(
        new OwnershipService(
            stubOwnershipStore({
                getOwner: async () => {
                    queries += 1;
                    return undefined;
                },
            }),
        ),
    );

    assert.equal(await guard.canActivate(ownershipContext(admin, "device-001")), true);
    assert.equal(queries, 0);
});

test("DeviceOwnershipGuard allows owners and rejects everyone else", async () => {
    const guard = new DeviceOwnershipGuard(
        new OwnershipService(
            stubOwnershipStore({
                getOwner: async (deviceId: string) =>
                    deviceId === "device-001" ? ownerSub : undefined,
            }),
        ),
    );

    assert.equal(await guard.canActivate(ownershipContext(owner, "device-001")), true);
    await assert.rejects(
        () => guard.canActivate(ownershipContext(owner, "device-002")),
        (error: unknown) =>
            error instanceof ForbiddenException
            && /does not own/.test(error.message),
    );
    await assert.rejects(
        () => guard.canActivate(ownershipContext(stranger, "device-001")),
        ForbiddenException,
    );
    assert.equal(await guard.canActivate(ownershipContext(admin, "device-002")), true);
    await assert.rejects(
        () => guard.canActivate(ownershipContext(owner, 42)),
        BadRequestException,
    );
    await assert.rejects(
        () => guard.canActivate(ownershipContext(undefined, "device-001")),
        UnauthorizedException,
    );
});

class FakePool implements PgPoolLike {
    public readonly queries: RecordedQuery[] = [];

    public constructor(
        private readonly handler: (sql: string) => PgQueryResultLike,
    ) {
    }

    public async query(
        sql: string,
        values?: unknown[],
    ): Promise<PgQueryResultLike> {
        this.queries.push(values === undefined ? {sql} : {sql, values});
        return this.handler(sql);
    }

    public async end(): Promise<void> {
    }
}

class FakePgPoolService extends PgPoolService {
    public constructor(
        configuration: BackendConfiguration,
        private readonly fakePool: PgPoolLike,
        private readonly fakeSecret: OnboardSecret,
    ) {
        super(configuration);
    }

    protected override createPool(): PgPoolLike {
        return this.fakePool;
    }

    protected override async fetchSecret(): Promise<OnboardSecret> {
        return this.fakeSecret;
    }
}

function resultWith(rows: unknown[], rowCount?: number): PgQueryResultLike {
    return {rows, rowCount: rowCount ?? rows.length};
}

test("PgOwnershipStore reads, upserts and lists ownership rows", async () => {
    const pool = new FakePool((sql) => {
        if (sql === "SELECT 1" || sql === DEVICE_OWNERSHIP_TABLE_SQL || sql === DEVICE_OWNERSHIP_EVENTS_TABLE_SQL) {
            return resultWith([]);
        }
        if (sql === SELECT_OWNERSHIP_SQL) {
            return resultWith([{user_sub: ownerSub}]);
        }
        if (sql === UPSERT_OWNERSHIP_SQL) {
            return resultWith([]);
        }
        assert.equal(sql, LIST_OWNED_DEVICES_SQL);
        return resultWith([{device_id: "device-002"}, {device_id: "device-001"}]);
    });
    const store = new PgOwnershipStore(
        new FakePgPoolService(baseConfiguration, pool, secret),
    );

    assert.equal(await store.getOwner("device-001"), ownerSub);
    assert.equal(pool.queries[0]?.sql, "SELECT 1");
    assert.equal(pool.queries[1]?.sql, DEVICE_OWNERSHIP_TABLE_SQL);
    assert.equal(pool.queries[2]?.sql, DEVICE_OWNERSHIP_EVENTS_TABLE_SQL);
    assert.equal(pool.queries[3]?.sql, SELECT_OWNERSHIP_SQL);
    assert.deepEqual(pool.queries[3]?.values, ["device-001"]);
    await store.setOwner("device-001", otherSub);
    assert.match(pool.queries[4]?.sql ?? "", /^WITH ownership AS \(INSERT INTO device_ownership/);
    assert.match(pool.queries[4]?.sql ?? "", /ON CONFLICT \(device_id\) DO UPDATE/);
    assert.deepEqual(pool.queries[4]?.values, ["device-001", otherSub]);
    assert.ok(UPSERT_OWNERSHIP_SQL.includes("INSERT INTO device_ownership_events"));
    assert.ok(UPSERT_OWNERSHIP_SQL.includes("'assign'"));
    assert.ok(UPSERT_OWNERSHIP_SQL.includes("IS DISTINCT FROM EXCLUDED.user_sub"));
    assert.deepEqual(await store.listOwnedDevices(ownerSub), [
        "device-002",
        "device-001",
    ]);
});

test("PgOwnershipStore returns no owner when the table has no row", async () => {
    const pool = new FakePool((sql) => {
        if (sql === "SELECT 1" || sql === DEVICE_OWNERSHIP_TABLE_SQL || sql === DEVICE_OWNERSHIP_EVENTS_TABLE_SQL) {
            return resultWith([]);
        }
        assert.equal(sql, SELECT_OWNERSHIP_SQL);
        return resultWith([]);
    });
    const store = new PgOwnershipStore(
        new FakePgPoolService(baseConfiguration, pool, secret),
    );
    assert.equal(await store.getOwner("device-404"), undefined);
});

test("PgOwnershipStore maps Postgres failures to OwnershipStoreError", async () => {
    const pool = new FakePool(() => {
        throw new Error("connection refused");
    });
    const store = new PgOwnershipStore(
        new FakePgPoolService(baseConfiguration, pool, secret),
    );
    await assert.rejects(() => store.getOwner("device-001"), OwnershipStoreError);
    await assert.rejects(
        () => store.setOwner("device-001", ownerSub),
        OwnershipStoreError,
    );
    await assert.rejects(
        () => store.listOwnedDevices(ownerSub),
        OwnershipStoreError,
    );
});

test("PgOwnershipStore without ONBOARD_DB_SECRET_ARN answers 503", async () => {
    const pool = new FakePool(() => {
        throw new Error("unreachable");
    });
    const store = new PgOwnershipStore(
        new FakePgPoolService(
            Object.freeze({
                region: baseConfiguration.region,
                telemetryTable: baseConfiguration.telemetryTable,
                port: baseConfiguration.port,
                cognito: cognitoConfiguration,
            }),
            pool,
            secret,
        ),
    );
    await assert.rejects(
        () => store.getOwner("device-001"),
        (error: unknown) =>
            error instanceof OwnershipStoreError
            && /ONBOARD_DB_SECRET_ARN/.test(error.message),
    );
    assert.equal(pool.queries.length, 0);
});

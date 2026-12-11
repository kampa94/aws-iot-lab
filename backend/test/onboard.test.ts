import assert from "node:assert/strict";
import {test} from "node:test";

import {
    BadRequestException,
    type ExecutionContext,
    ConflictException,
    Logger,
    NotFoundException,
    ServiceUnavailableException,
    UnauthorizedException,
} from "@nestjs/common";

import type {BackendConfiguration} from "../src/config/configuration";
import {
    isUniqueViolation,
    ONBOARD_TABLE_SQL,
    type OnboardDbRow,
    type OnboardRow,
    type OnboardSecret,
    parseOnboardDeviceId,
    parseOnboardSecret,
    toOnboardRow,
} from "../src/lib/onboard";
import {ValidationError} from "../src/lib/validate";
import {AdminKeyGuard} from "../src/onboard/admin-key.guard";
import {OnboardService} from "../src/onboard/onboard.service";
import type {OnboardStore} from "../src/onboard/onboard-store";
import {
    PgOnboardStore,
    type PgPoolLike,
    type PgQueryResultLike,
} from "../src/onboard/pg-onboard-store";

Logger.overrideLogger(false);

const baseConfiguration: BackendConfiguration = Object.freeze({
    region: "eu-west-1",
    telemetryTable: "nexpressed-telemetry",
    port: 3000,
    adminKey: "test-admin-key",
    onboardSecretArn:
        "arn:aws:secretsmanager:eu-west-1:000000000000:secret:onboard-db",
});

const disabledConfiguration: BackendConfiguration = Object.freeze({
    region: "eu-west-1",
    telemetryTable: "nexpressed-telemetry",
    port: 3000,
});

const secret: OnboardSecret = {
    username: "onboard",
    password: "p@ss:word",
    host: "onboard-db.example.com",
    port: 5432,
    dbname: "onboard",
};

const createdAt = new Date("2026-12-11T10:00:00.000Z");
const claimedAt = new Date("2026-12-11T11:00:00.000Z");

const pendingRow: OnboardRow = {
    deviceId: "device-001",
    status: "pending",
    createdAt: "2026-12-11T10:00:00.000Z",
    claimedAt: null,
};

test("parseOnboardDeviceId accepts ThingName-like ids and rejects the rest", () => {
    assert.equal(parseOnboardDeviceId("device-001"), "device-001");
    assert.equal(parseOnboardDeviceId("a:b_c-D9"), "a:b_c-D9");
    assert.equal(parseOnboardDeviceId("x".repeat(128)), "x".repeat(128));
    for (const invalid of [
        undefined,
        42,
        "",
        "   ",
        "a b",
        "a/b",
        "../etc/passwd",
        "café",
        "x".repeat(129),
    ]) {
        assert.throws(() => parseOnboardDeviceId(invalid), ValidationError);
    }
});

test("toOnboardRow maps snake_case database rows to ISO strings", () => {
    const pending: OnboardDbRow = {
        device_id: "device-001",
        status: "pending",
        created_at: createdAt,
        claimed_at: null,
    };
    assert.deepEqual(toOnboardRow(pending), pendingRow);
    const claimed: OnboardDbRow = {
        device_id: "device-002",
        status: "claimed",
        created_at: createdAt,
        claimed_at: claimedAt,
    };
    assert.deepEqual(toOnboardRow(claimed), {
        deviceId: "device-002",
        status: "claimed",
        createdAt: "2026-12-11T10:00:00.000Z",
        claimedAt: "2026-12-11T11:00:00.000Z",
    });
});

test("parseOnboardSecret validates the Secrets Manager JSON payload", () => {
    assert.deepEqual(
        parseOnboardSecret(
            JSON.stringify({
                username: "onboard",
                password: "secret",
                host: "db.example.com",
                port: 5432,
                dbname: "onboard",
            }),
        ),
        {
            username: "onboard",
            password: "secret",
            host: "db.example.com",
            port: 5432,
            dbname: "onboard",
        },
    );
    for (const raw of [
        "not-json",
        "42",
        "null",
        JSON.stringify({username: "onboard"}),
        JSON.stringify({
            username: "onboard",
            password: "secret",
            host: "db.example.com",
            port: "5432",
            dbname: "onboard",
        }),
    ]) {
        assert.throws(() => parseOnboardSecret(raw), Error);
    }
});

test("isUniqueViolation detects only SQLSTATE 23505", () => {
    assert.equal(
        isUniqueViolation(Object.assign(new Error("duplicate"), {code: "23505"})),
        true,
    );
    assert.equal(
        isUniqueViolation(Object.assign(new Error("other"), {code: "42P01"})),
        false,
    );
    assert.equal(isUniqueViolation(new Error("no code")), false);
    assert.equal(isUniqueViolation("23505"), false);
});

function guardContext(header: string | undefined): ExecutionContext {
    const request = {
        header: () => header,
    };
    const context = {
        switchToHttp: () => ({getRequest: () => request}),
    };
    return context as unknown as ExecutionContext;
}

test("AdminKeyGuard answers 503 without ADMIN_KEY and 401 on wrong key", () => {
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

function stubStore(overrides: Partial<OnboardStore>): OnboardStore {
    return {
        insert: async () => pendingRow,
        list: async () => [pendingRow],
        remove: async () => true,
        ...overrides,
    };
}

test("OnboardService validates deviceId and maps it to 400", async () => {
    const service = new OnboardService(
        stubStore({
            insert: async (deviceId: string) => ({...pendingRow, deviceId}),
        }),
    );
    for (const invalid of [undefined, 42, "", "a/b", "x".repeat(129)]) {
        await assert.rejects(() => service.create(invalid), BadRequestException);
        await assert.rejects(() => service.remove(invalid), BadRequestException);
    }
    assert.deepEqual(await service.create("device-001"), pendingRow);
    assert.deepEqual(await service.list(), {items: [pendingRow]});
});

test("OnboardService maps missing devices to 404 and conflicts to 409", async () => {
    const missing = new OnboardService(stubStore({remove: async () => false}));
    await assert.rejects(
        () => missing.remove("device-001"),
        (error: unknown) =>
            error instanceof NotFoundException
            && /device-001/.test(error.message),
    );

    const conflicting = new OnboardService(
        stubStore({
            insert: async () => {
                throw new ConflictException("already on the onboard list.");
            },
        }),
    );
    await assert.rejects(
        () => conflicting.create("device-001"),
        ConflictException,
    );
});

interface RecordedQuery {
    readonly sql: string;
    readonly values?: unknown[];
}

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

class FakePgOnboardStore extends PgOnboardStore {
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

test("PgOnboardStore migrates on first use, then inserts and lists rows", async () => {
    const pool = new FakePool((sql) => {
        if (sql === ONBOARD_TABLE_SQL) {
            return resultWith([]);
        }
        assert.ok(sql.startsWith("INSERT INTO onboard_list"));
        return resultWith([
            {
                device_id: "device-001",
                status: "pending",
                created_at: createdAt,
                claimed_at: null,
            },
        ]);
    });
    const store = new FakePgOnboardStore(baseConfiguration, pool, secret);

    assert.deepEqual(await store.insert("device-001"), pendingRow);
    assert.equal(pool.queries.length, 2);
    assert.match(
        pool.queries[0]?.sql ?? "",
        /^CREATE TABLE IF NOT EXISTS onboard_list \(/,
    );
    assert.deepEqual(pool.queries[1]?.values, ["device-001"]);

    const listingPool = new FakePool((sql) => {
        if (sql === ONBOARD_TABLE_SQL) {
            return resultWith([]);
        }
        assert.ok(sql.startsWith("SELECT device_id, status, created_at, claimed_at"));
        return resultWith([
            {
                device_id: "device-002",
                status: "claimed",
                created_at: createdAt,
                claimed_at: claimedAt,
            },
            {
                device_id: "device-001",
                status: "pending",
                created_at: createdAt,
                claimed_at: null,
            },
        ]);
    });
    const listingStore = new FakePgOnboardStore(
        baseConfiguration,
        listingPool,
        secret,
    );
    assert.deepEqual(await listingStore.list(), [
        {
            deviceId: "device-002",
            status: "claimed",
            createdAt: "2026-12-11T10:00:00.000Z",
            claimedAt: "2026-12-11T11:00:00.000Z",
        },
        pendingRow,
    ]);
});

test("PgOnboardStore maps duplicate inserts to 409", async () => {
    const pool = new FakePool((sql) => {
        if (sql === ONBOARD_TABLE_SQL) {
            return resultWith([]);
        }
        throw Object.assign(
            new Error(
                'duplicate key value violates unique constraint "onboard_list_pkey"',
            ),
            {code: "23505"},
        );
    });
    const store = new FakePgOnboardStore(baseConfiguration, pool, secret);
    await assert.rejects(
        () => store.insert("device-001"),
        (error: unknown) =>
            error instanceof ConflictException
            && /already on the onboard list/.test(error.message),
    );
});

test("PgOnboardStore reports deletions through a boolean", async () => {
    const deleteRowCount = async (rowCount: number): Promise<boolean> => {
        const pool = new FakePool((sql) => {
            if (sql === ONBOARD_TABLE_SQL) {
                return resultWith([]);
            }
            assert.ok(sql.startsWith("DELETE FROM onboard_list"));
            return resultWith([], rowCount);
        });
        const store = new FakePgOnboardStore(baseConfiguration, pool, secret);
        const removed = await store.remove("device-001");
        assert.deepEqual(pool.queries[1]?.values, ["device-001"]);
        return removed;
    };
    assert.equal(await deleteRowCount(1), true);
    assert.equal(await deleteRowCount(0), false);
});

test("PgOnboardStore without ONBOARD_DB_SECRET_ARN answers 503 without touching Postgres", async () => {
    const pool = new FakePool(() => {
        throw new Error("unreachable");
    });
    const store = new FakePgOnboardStore(disabledConfiguration, pool, secret);
    await assert.rejects(
        () => store.list(),
        (error: unknown) =>
            error instanceof ServiceUnavailableException
            && /ONBOARD_DB_SECRET_ARN/.test(error.message),
    );
    assert.equal(pool.queries.length, 0);
});

test("PgOnboardStore maps Postgres failures to 503 and keeps the app alive", async () => {
    const pool = new FakePool(() => {
        throw new Error("connection refused");
    });
    const store = new FakePgOnboardStore(baseConfiguration, pool, secret);
    await assert.rejects(() => store.list(), ServiceUnavailableException);
    await store.onModuleInit();
});

import assert from "node:assert/strict";
import {test} from "node:test";

import {
    BadRequestException,
    type ExecutionContext,
    ConflictException,
    ForbiddenException,
    Logger,
    NotFoundException,
    ServiceUnavailableException,
    UnauthorizedException,
} from "@nestjs/common";

import {JwtAuthGuard, type JwtVerifierLike,} from "../src/auth/jwt-auth.guard";
import type {AuthUser} from "../src/auth/request-user";
import type {BackendConfiguration, CognitoConfiguration,} from "../src/config/configuration";
import {
    CLAIM_ONBOARD_SQL,
    DEVICE_OWNERSHIP_EVENTS_TABLE_SQL,
    isUniqueViolation,
    ONBOARD_OWNER_COLUMN_SQL,
    ONBOARD_TABLE_SQL,
    type OnboardDbRow,
    type OnboardRow,
    type OnboardSecret,
    parseOnboardDeviceId,
    parseOnboardSecret,
    RELEASE_CLAIMED_ONBOARD_SQL,
    RELEASE_PENDING_ONBOARD_SQL,
    SELECT_ONBOARD_DEVICE_SQL,
    TAKEOVER_ONBOARD_SQL,
    toOnboardRow,
    UPSERT_DEVICE_OWNERSHIP_SQL,
} from "../src/lib/onboard";
import {OnboardService} from "../src/onboard/onboard.service";
import type {OnboardStore} from "../src/onboard/onboard-store";
import {PgOnboardStore} from "../src/onboard/pg-onboard-store";
import {
    PgPoolError,
    PgPoolService,
    type PgPoolLike,
    type PgQueryResultLike,
} from "../src/db/pg-pool.service";
import {
    OnboardConflictError,
    OnboardStoreError,
} from "../src/onboard/onboard-store";
import {ValidationError} from "../src/lib/validate";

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

const ownerSub = "9d0c0f16-8e9a-4f2d-a1b2-c3d4e5f60718";
const otherSub = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";

const pendingRow: OnboardRow = {
    deviceId: "device-001",
    status: "pending",
    owner: null,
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
        owner: null,
        created_at: createdAt,
        claimed_at: null,
    };
    assert.deepEqual(toOnboardRow(pending), pendingRow);
    const claimed: OnboardDbRow = {
        device_id: "device-002",
        status: "claimed",
        owner: ownerSub,
        created_at: createdAt,
        claimed_at: claimedAt,
    };
    assert.deepEqual(toOnboardRow(claimed), {
        deviceId: "device-002",
        status: "claimed",
        owner: ownerSub,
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

interface JwtRequest {
    headers: {authorization?: string};
    user?: AuthUser;
}

function jwtContext(authorization: string | undefined): ExecutionContext {
    const request: JwtRequest = {headers: {}};
    if (authorization !== undefined) {
        request.headers.authorization = authorization;
    }
    const context = {
        switchToHttp: () => ({getRequest: () => request}),
    };
    return context as unknown as ExecutionContext;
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

test("JwtAuthGuard answers 503 without Cognito config and 401 on a bad token", async () => {
    const disabled = new FakeJwtAuthGuard(
        disabledConfiguration,
        async () => ({}),
    );
    await assert.rejects(
        () => disabled.canActivate(jwtContext("Bearer any")),
        (error: unknown) =>
            error instanceof ServiceUnavailableException
            && /COGNITO/.test(error.message),
    );

    const guard = new FakeJwtAuthGuard(
        baseConfiguration,
        async (idToken: string) => {
            if (idToken !== "good-token") {
                throw new Error("verification failed");
            }
            return {sub: ownerSub};
        },
    );
    await assert.rejects(
        () => guard.canActivate(jwtContext(undefined)),
        UnauthorizedException,
    );
    await assert.rejects(
        () => guard.canActivate(jwtContext("not-a-bearer-token")),
        UnauthorizedException,
    );
    await assert.rejects(
        () => guard.canActivate(jwtContext("Bearer bad-token")),
        UnauthorizedException,
    );
    assert.equal(
        await guard.canActivate(jwtContext(`Bearer good-token`)),
        true,
    );
});

function stubStore(overrides: Partial<OnboardStore>): OnboardStore {
    return {
        insert: async () => pendingRow,
        list: async () => [pendingRow],
        get: async () => pendingRow,
        remove: async () => true,
        claim: async () => undefined,
        release: async () => pendingRow,
        linkOwnership: async () => undefined,
        ...overrides,
    };
}

test("OnboardService validates deviceId and maps it to 400", async () => {
    const service = new OnboardService(
        stubStore({
            insert: async (deviceId: string, owner: string | null) =>
                ({...pendingRow, deviceId, owner}),
        }),
    );
    for (const invalid of [undefined, 42, "", "a/b", "x".repeat(129)]) {
        await assert.rejects(
            () => service.create(invalid, null),
            BadRequestException,
        );
        await assert.rejects(() => service.remove(invalid), BadRequestException);
    }
    assert.deepEqual(await service.create("device-001", null), pendingRow);
    assert.deepEqual(await service.create("device-001", ownerSub), {...pendingRow, owner: ownerSub});
    assert.deepEqual(await service.list(), [pendingRow]);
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
                throw new OnboardConflictError("already on the onboard list.");
            },
        }),
    );
    await assert.rejects(
        () => conflicting.create("device-001", null),
        (error: unknown) =>
            error instanceof ConflictException
            && /already on the onboard list/.test(error.message),
    );
});

test("OnboardService maps store failures to 503", async () => {
    const unavailable = new OnboardService(
        stubStore({
            list: async () => {
                throw new OnboardStoreError(
                    "Onboard list storage is unavailable: Postgres select failed.",
                );
            },
        }),
    );
    await assert.rejects(
        () => unavailable.list(),
        (error: unknown) =>
            error instanceof ServiceUnavailableException
            && error.message
                === "Onboard list storage is unavailable: Postgres select failed.",
    );
});

test("OnboardService claimForUser reserves rows and maps failures", async () => {
    const calls: {deviceId: string; userSub: string}[] = [];
    const linked: {deviceId: string; userSub: string}[] = [];
    const reserving = new OnboardService(
        stubStore({
            claim: async (deviceId: string, userSub: string) => {
                calls.push({deviceId, userSub});
                return {...pendingRow, deviceId, owner: userSub};
            },
        }),
    );
    assert.deepEqual(await reserving.claimForUser("device-001", ownerSub), {
        ...pendingRow,
        owner: ownerSub,
    });
    assert.deepEqual(calls, [{deviceId: "device-001", userSub: ownerSub}]);
    for (const invalid of [undefined, 42, "", "a/b", "x".repeat(129)]) {
        await assert.rejects(
            () => reserving.claimForUser(invalid, ownerSub),
            BadRequestException,
        );
    }

    const missing = new OnboardService(
        stubStore({claim: async () => undefined}),
    );
    await assert.rejects(
        () => missing.claimForUser("device-404", ownerSub),
        (error: unknown) =>
            error instanceof NotFoundException
            && /not in the onboard list/.test(error.message),
    );

    const pendingOwn = new OnboardService(
        stubStore({
            claim: async () => ({...pendingRow, owner: ownerSub}),
        }),
    );
    assert.deepEqual(
        await pendingOwn.claimForUser("device-001", ownerSub),
        {...pendingRow, owner: ownerSub},
    );

    const pendingOther = new OnboardService(
        stubStore({
            claim: async () => ({...pendingRow, owner: otherSub}),
        }),
    );
    await assert.rejects(
        () => pendingOther.claimForUser("device-001", ownerSub),
        (error: unknown) =>
            error instanceof ForbiddenException
            && /reserved by another user/.test(error.message),
    );

    const claimedOwn = new OnboardService(
        stubStore({
            claim: async () => ({
                ...pendingRow,
                status: "claimed",
                owner: ownerSub,
            }),
            linkOwnership: async (deviceId: string, userSub: string) => {
                linked.push({deviceId, userSub});
            },
        }),
    );
    assert.deepEqual(await claimedOwn.claimForUser("device-001", ownerSub), {
        ...pendingRow,
        status: "claimed",
        owner: ownerSub,
    });
    assert.deepEqual(linked, [{deviceId: "device-001", userSub: ownerSub}]);

    const claimedOther = new OnboardService(
        stubStore({
            claim: async () => ({
                ...pendingRow,
                status: "claimed",
                owner: otherSub,
            }),
        }),
    );
    await assert.rejects(
        () => claimedOther.claimForUser("device-001", ownerSub),
        (error: unknown) =>
            error instanceof ForbiddenException
            && /already activated/.test(error.message),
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

test("PgOnboardStore initializes the pool, migrates, then inserts and lists rows", async () => {
    const pool = new FakePool((sql) => {
        if (sql === "SELECT 1" || sql === ONBOARD_TABLE_SQL || sql === ONBOARD_OWNER_COLUMN_SQL || sql === DEVICE_OWNERSHIP_EVENTS_TABLE_SQL) {
            return resultWith([]);
        }
        assert.ok(sql.startsWith("INSERT INTO onboard_list"));
        return resultWith([
            {
                device_id: "device-001",
                status: "pending",
                owner: ownerSub,
                created_at: createdAt,
                claimed_at: null,
            },
        ]);
    });
    const store = new PgOnboardStore(new FakePgPoolService(baseConfiguration, pool, secret));

    assert.deepEqual(await store.insert("device-001", ownerSub), {
        ...pendingRow,
        owner: ownerSub,
    });
    assert.equal(pool.queries.length, 5);
    assert.equal(pool.queries[0]?.sql, "SELECT 1");
    assert.match(
        pool.queries[1]?.sql ?? "",
        /^CREATE TABLE IF NOT EXISTS onboard_list \(/,
    );
    assert.ok(pool.queries[1]?.sql.includes("owner TEXT"));
    assert.equal(pool.queries[2]?.sql, ONBOARD_OWNER_COLUMN_SQL);
    assert.equal(pool.queries[3]?.sql, DEVICE_OWNERSHIP_EVENTS_TABLE_SQL);
    assert.deepEqual(pool.queries[4]?.values, ["device-001", ownerSub]);

    const listingPool = new FakePool((sql) => {
        if (sql === "SELECT 1" || sql === ONBOARD_TABLE_SQL || sql === ONBOARD_OWNER_COLUMN_SQL || sql === DEVICE_OWNERSHIP_EVENTS_TABLE_SQL) {
            return resultWith([]);
        }
        assert.ok(sql.startsWith("SELECT device_id, status, owner, created_at, claimed_at"));
        return resultWith([
            {
                device_id: "device-002",
                status: "claimed",
                owner: ownerSub,
                created_at: createdAt,
                claimed_at: claimedAt,
            },
            {
                device_id: "device-001",
                status: "pending",
                owner: null,
                created_at: createdAt,
                claimed_at: null,
            },
        ]);
    });
    const listingStore = new PgOnboardStore(
        new FakePgPoolService(baseConfiguration, listingPool, secret),
    );
    assert.deepEqual(await listingStore.list(), [
        {
            deviceId: "device-002",
            status: "claimed",
            owner: ownerSub,
            createdAt: "2026-12-11T10:00:00.000Z",
            claimedAt: "2026-12-11T11:00:00.000Z",
        },
        pendingRow,
    ]);
});

test("PgOnboardStore inserts a null owner when no owner is given", async () => {
    const pool = new FakePool((sql) => {
        if (sql === "SELECT 1" || sql === ONBOARD_TABLE_SQL || sql === ONBOARD_OWNER_COLUMN_SQL || sql === DEVICE_OWNERSHIP_EVENTS_TABLE_SQL) {
            return resultWith([]);
        }
        assert.ok(sql.startsWith("INSERT INTO onboard_list"));
        return resultWith([
            {
                device_id: "device-003",
                status: "pending",
                owner: null,
                created_at: createdAt,
                claimed_at: null,
            },
        ]);
    });
    const store = new PgOnboardStore(new FakePgPoolService(baseConfiguration, pool, secret));
    assert.deepEqual(await store.insert("device-003", null), {
        ...pendingRow,
        deviceId: "device-003",
    });
    assert.deepEqual(pool.queries[4]?.values, ["device-003", null]);
});

test("PgOnboardStore maps duplicate inserts to 409", async () => {
    const pool = new FakePool((sql) => {
        if (sql === "SELECT 1" || sql === ONBOARD_TABLE_SQL || sql === ONBOARD_OWNER_COLUMN_SQL || sql === DEVICE_OWNERSHIP_EVENTS_TABLE_SQL) {
            return resultWith([]);
        }
        throw Object.assign(
            new Error(
                'duplicate key value violates unique constraint "onboard_list_pkey"',
            ),
            {code: "23505"},
        );
    });
    const store = new PgOnboardStore(new FakePgPoolService(baseConfiguration, pool, secret));
    await assert.rejects(
        () => store.insert("device-001", null),
        (error: unknown) =>
            error instanceof OnboardConflictError
            && /already on the onboard list/.test(error.message),
    );
});

test("PgOnboardStore claims pending rows and reads rows when the claim matches none", async () => {
    const dbRow = (owner: string | null): OnboardDbRow => ({
        device_id: "device-001",
        status: "pending",
        owner,
        created_at: createdAt,
        claimed_at: null,
    });

    const claimedPool = new FakePool((sql) => {
        if (sql === "SELECT 1" || sql === ONBOARD_TABLE_SQL || sql === ONBOARD_OWNER_COLUMN_SQL || sql === DEVICE_OWNERSHIP_EVENTS_TABLE_SQL) {
            return resultWith([]);
        }
        assert.equal(sql, CLAIM_ONBOARD_SQL);
        return resultWith([dbRow(ownerSub)]);
    });
    const claimedStore = new PgOnboardStore(
        new FakePgPoolService(baseConfiguration, claimedPool, secret),
    );
    assert.deepEqual(await claimedStore.claim("device-001", ownerSub), {
        ...pendingRow,
        owner: ownerSub,
    });
    assert.deepEqual(claimedPool.queries[4]?.values, ["device-001", ownerSub]);
    assert.ok(CLAIM_ONBOARD_SQL.includes("INSERT INTO device_ownership_events"));
    assert.ok(CLAIM_ONBOARD_SQL.includes("'claim'"));
    assert.ok(CLAIM_ONBOARD_SQL.includes("owner IS NULL"));

    const existingPool = new FakePool((sql) => {
        if (sql === "SELECT 1" || sql === ONBOARD_TABLE_SQL || sql === ONBOARD_OWNER_COLUMN_SQL || sql === DEVICE_OWNERSHIP_EVENTS_TABLE_SQL) {
            return resultWith([]);
        }
        if (sql === CLAIM_ONBOARD_SQL) {
            return resultWith([]);
        }
        if (sql === TAKEOVER_ONBOARD_SQL) {
            return resultWith([]);
        }
        assert.equal(sql, SELECT_ONBOARD_DEVICE_SQL);
        return resultWith([
            {
                device_id: "device-001",
                status: "claimed",
                owner: ownerSub,
                created_at: createdAt,
                claimed_at: claimedAt,
            },
        ]);
    });
    const existingStore = new PgOnboardStore(
        new FakePgPoolService(baseConfiguration, existingPool, secret),
    );
    assert.deepEqual(await existingStore.claim("device-001", otherSub), {
        deviceId: "device-001",
        status: "claimed",
        owner: ownerSub,
        createdAt: "2026-12-11T10:00:00.000Z",
        claimedAt: "2026-12-11T11:00:00.000Z",
    });
    assert.deepEqual(existingPool.queries[6]?.values, ["device-001"]);

    const missingPool = new FakePool((sql) => {
        if (sql === "SELECT 1" || sql === ONBOARD_TABLE_SQL || sql === ONBOARD_OWNER_COLUMN_SQL || sql === DEVICE_OWNERSHIP_EVENTS_TABLE_SQL) {
            return resultWith([]);
        }
        if (sql === CLAIM_ONBOARD_SQL) {
            return resultWith([]);
        }
        if (sql === TAKEOVER_ONBOARD_SQL) {
            return resultWith([]);
        }
        assert.equal(sql, SELECT_ONBOARD_DEVICE_SQL);
        return resultWith([]);
    });
    const missingStore = new PgOnboardStore(
        new FakePgPoolService(baseConfiguration, missingPool, secret),
    );
    assert.equal(await missingStore.claim("device-404", ownerSub), undefined);
});

test("PgOnboardStore takes over a claimed row without owner in one statement", async () => {
    const pool = new FakePool((sql) => {
        if (sql === "SELECT 1" || sql === ONBOARD_TABLE_SQL || sql === ONBOARD_OWNER_COLUMN_SQL || sql === DEVICE_OWNERSHIP_EVENTS_TABLE_SQL) {
            return resultWith([]);
        }
        if (sql === CLAIM_ONBOARD_SQL) {
            return resultWith([]);
        }
        assert.equal(sql, TAKEOVER_ONBOARD_SQL);
        return resultWith([
            {
                device_id: "device-001",
                status: "claimed",
                owner: ownerSub,
                created_at: createdAt,
                claimed_at: claimedAt,
            },
        ]);
    });
    const store = new PgOnboardStore(new FakePgPoolService(baseConfiguration, pool, secret));
    assert.deepEqual(await store.claim("device-001", ownerSub), {
        deviceId: "device-001",
        status: "claimed",
        owner: ownerSub,
        createdAt: "2026-12-11T10:00:00.000Z",
        claimedAt: "2026-12-11T11:00:00.000Z",
    });
    assert.deepEqual(pool.queries[5]?.values, ["device-001", ownerSub]);
    assert.equal(pool.queries.length, 6);
    assert.match(
        TAKEOVER_ONBOARD_SQL,
        /^WITH claimed AS \(UPDATE onboard_list SET owner = \$2 WHERE device_id = \$1 AND status = 'claimed' AND owner IS NULL RETURNING/,
    );
    assert.ok(TAKEOVER_ONBOARD_SQL.includes("INSERT INTO device_ownership (device_id, user_sub)"));
    assert.ok(TAKEOVER_ONBOARD_SQL.includes("ON CONFLICT (device_id) DO UPDATE SET user_sub = EXCLUDED.user_sub, updated_at = now()"));
    assert.ok(TAKEOVER_ONBOARD_SQL.includes("INSERT INTO device_ownership_events"));
    assert.ok(TAKEOVER_ONBOARD_SQL.includes("'claim'"));
});

test("PgOnboardStore releases claimed and pending rows with provenance", async () => {
    const releasedRow = (status: "pending" | "claimed"): OnboardDbRow => ({
        device_id: "device-001",
        status,
        owner: null,
        created_at: createdAt,
        claimed_at: status === "claimed" ? claimedAt : null,
    });
    const claimedPool = new FakePool((sql) => {
        if (sql === "SELECT 1" || sql === ONBOARD_TABLE_SQL || sql === ONBOARD_OWNER_COLUMN_SQL || sql === DEVICE_OWNERSHIP_EVENTS_TABLE_SQL) {
            return resultWith([]);
        }
        assert.equal(sql, RELEASE_CLAIMED_ONBOARD_SQL);
        return resultWith([releasedRow("claimed")]);
    });
    const claimedStore = new PgOnboardStore(
        new FakePgPoolService(baseConfiguration, claimedPool, secret),
    );
    assert.deepEqual(
        await claimedStore.release("device-001", ownerSub, "claimed"),
        {
            deviceId: "device-001",
            status: "claimed",
            owner: null,
            createdAt: createdAt.toISOString(),
            claimedAt: claimedAt.toISOString(),
        },
    );
    assert.deepEqual(claimedPool.queries[4]?.values, ["device-001", ownerSub]);
    assert.ok(RELEASE_CLAIMED_ONBOARD_SQL.includes("DELETE FROM device_ownership"));
    assert.ok(RELEASE_CLAIMED_ONBOARD_SQL.includes("INSERT INTO device_ownership_events"));
    assert.ok(RELEASE_CLAIMED_ONBOARD_SQL.includes("previous_owner, 'release'"));

    const pendingPool = new FakePool((sql) => {
        if (sql === "SELECT 1" || sql === ONBOARD_TABLE_SQL || sql === ONBOARD_OWNER_COLUMN_SQL || sql === DEVICE_OWNERSHIP_EVENTS_TABLE_SQL) {
            return resultWith([]);
        }
        assert.equal(sql, RELEASE_PENDING_ONBOARD_SQL);
        return resultWith([releasedRow("pending")]);
    });
    const pendingStore = new PgOnboardStore(
        new FakePgPoolService(baseConfiguration, pendingPool, secret),
    );
    assert.deepEqual(
        await pendingStore.release("device-001", ownerSub, "pending"),
        {...pendingRow, owner: null},
    );
    assert.ok(!RELEASE_PENDING_ONBOARD_SQL.includes("DELETE FROM device_ownership"));
    assert.ok(RELEASE_PENDING_ONBOARD_SQL.includes("previous_owner, 'release'"));
});

test("PgOnboardStore.linkOwnership upserts device_ownership and maps failures", async () => {
    const pool = new FakePool((sql) => {
        if (sql === "SELECT 1" || sql === ONBOARD_TABLE_SQL || sql === ONBOARD_OWNER_COLUMN_SQL || sql === DEVICE_OWNERSHIP_EVENTS_TABLE_SQL) {
            return resultWith([]);
        }
        assert.equal(sql, UPSERT_DEVICE_OWNERSHIP_SQL);
        return resultWith([], 1);
    });
    const store = new PgOnboardStore(new FakePgPoolService(baseConfiguration, pool, secret));
    await store.linkOwnership("device-001", ownerSub);
    assert.deepEqual(pool.queries[4]?.values, ["device-001", ownerSub]);
    assert.match(UPSERT_DEVICE_OWNERSHIP_SQL, /ON CONFLICT \(device_id\) DO UPDATE SET user_sub = EXCLUDED\.user_sub, updated_at = now\(\)/);

    const failing = new PgOnboardStore(
        new FakePgPoolService(
            baseConfiguration,
            new FakePool((sql) => {
                if (sql === "SELECT 1" || sql === ONBOARD_TABLE_SQL || sql === ONBOARD_OWNER_COLUMN_SQL || sql === DEVICE_OWNERSHIP_EVENTS_TABLE_SQL) {
                    return resultWith([]);
                }
                throw new Error("connection refused");
            }),
            secret,
        ),
    );
    await assert.rejects(
        () => failing.linkOwnership("device-001", ownerSub),
        OnboardStoreError,
    );
});

test("PgOnboardStore reports deletions through a boolean", async () => {
    const deleteRowCount = async (rowCount: number): Promise<boolean> => {
        const pool = new FakePool((sql) => {
            if (sql === "SELECT 1" || sql === ONBOARD_TABLE_SQL || sql === ONBOARD_OWNER_COLUMN_SQL || sql === DEVICE_OWNERSHIP_EVENTS_TABLE_SQL) {
                return resultWith([]);
            }
            assert.ok(sql.startsWith("DELETE FROM onboard_list"));
            return resultWith([], rowCount);
        });
        const store = new PgOnboardStore(new FakePgPoolService(baseConfiguration, pool, secret));
        const removed = await store.remove("device-001");
        assert.deepEqual(pool.queries[4]?.values, ["device-001"]);
        return removed;
    };
    assert.equal(await deleteRowCount(1), true);
    assert.equal(await deleteRowCount(0), false);
});

test("PgPoolService without ONBOARD_DB_SECRET_ARN answers 503 without touching Postgres", async () => {
    const pool = new FakePool(() => {
        throw new Error("unreachable");
    });
    const pgPool = new FakePgPoolService(disabledConfiguration, pool, secret);
    await assert.rejects(
        () => pgPool.getPool(),
        (error: unknown) =>
            error instanceof PgPoolError
            && /ONBOARD_DB_SECRET_ARN/.test(error.message),
    );
    const store = new PgOnboardStore(pgPool);
    await assert.rejects(
        () => store.list(),
        (error: unknown) =>
            error instanceof OnboardStoreError
            && /ONBOARD_DB_SECRET_ARN/.test(error.message),
    );
    assert.equal(pool.queries.length, 0);
});

test("PgOnboardStore migration stays idempotent when ensure runs again", async () => {
    const pool = new FakePool(() => resultWith([]));
    const store = new PgOnboardStore(
        new FakePgPoolService(baseConfiguration, pool, secret),
    );
    await store.onModuleInit();
    await store.onModuleInit();
    assert.equal(
        pool.queries.filter(
            ({sql}) => sql === DEVICE_OWNERSHIP_EVENTS_TABLE_SQL,
        ).length,
        1,
    );
    assert.match(
        DEVICE_OWNERSHIP_EVENTS_TABLE_SQL,
        /^CREATE TABLE IF NOT EXISTS device_ownership_events \(/,
    );
});

test("PgOnboardStore maps migration failures to 503 and retries on the next call", async () => {
    let migrations = 0;
    const pool = new FakePool((sql) => {
        if (sql === "SELECT 1") {
            return resultWith([]);
        }
        if (sql === ONBOARD_TABLE_SQL || sql === ONBOARD_OWNER_COLUMN_SQL || sql === DEVICE_OWNERSHIP_EVENTS_TABLE_SQL) {
            migrations += 1;
            throw new Error("relation checksum mismatch");
        }
        return resultWith([]);
    });
    const store = new PgOnboardStore(new FakePgPoolService(baseConfiguration, pool, secret));
    await assert.rejects(
        () => store.list(),
        (error: unknown) =>
            error instanceof OnboardStoreError
            && /migrate/.test(error.message),
    );
    await store.onModuleInit();
    assert.equal(migrations, 2);
});

test("PgOnboardStore maps Postgres failures to OnboardStoreError and keeps the app alive", async () => {
    const pool = new FakePool(() => {
        throw new Error("connection refused");
    });
    const store = new PgOnboardStore(new FakePgPoolService(baseConfiguration, pool, secret));
    await assert.rejects(() => store.list(), OnboardStoreError);
    await store.onModuleInit();
});

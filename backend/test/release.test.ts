import assert from "node:assert/strict";
import {test} from "node:test";

import {
    BadRequestException,
    ForbiddenException,
    NotFoundException,
    ServiceUnavailableException,
} from "@nestjs/common";

import type {AuthUser} from "../src/auth/request-user";
import type {OnboardRow} from "../src/lib/onboard";
import type {OnboardStore} from "../src/onboard/onboard-store";
import {ReleaseService} from "../src/onboard/release.service";
import {
    ShadowError,
    type ShadowDataClient,
    type ShadowView,
} from "../src/shadow/shadow-data.client";

const ownerSub = "9d0c0f16-8e9a-4f2d-a1b2-c3d4e5f60718";
const otherSub = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";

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
const admin: AuthUser = {
    sub: otherSub,
    email: "admin@example.com",
    groups: ["admins"],
};

const claimedRow: OnboardRow = {
    deviceId: "device-001",
    status: "claimed",
    owner: ownerSub,
    createdAt: "2026-12-11T10:00:00.000Z",
    claimedAt: "2026-12-11T11:00:00.000Z",
};
const pendingRow: OnboardRow = {
    deviceId: "device-001",
    status: "pending",
    owner: ownerSub,
    createdAt: "2026-12-11T10:00:00.000Z",
    claimedAt: null,
};

const shadowView: ShadowView = {
    desired: {reset: true},
    reported: null,
    version: 4,
    timestamp: 1_762_000_000,
};

class FakeShadowDataClient implements ShadowDataClient {
    public readonly updates: Array<{thingName: string; desired: object}> = [];

    public constructor(
        private readonly failure?: Error,
        private readonly onUpdate?: () => void,
    ) {
    }

    public async getShadow(): Promise<ShadowView> {
        return shadowView;
    }

    public async updateShadow(
        thingName: string,
        desired: object,
    ): Promise<ShadowView> {
        this.updates.push({thingName, desired});
        this.onUpdate?.();
        if (this.failure !== undefined) {
            throw this.failure;
        }
        return shadowView;
    }
}

function stubStore(overrides: Partial<OnboardStore> = {}): OnboardStore {
    return {
        insert: async () => pendingRow,
        list: async () => [pendingRow],
        get: async () => pendingRow,
        remove: async () => true,
        claim: async () => pendingRow,
        release: async () => ({...pendingRow, owner: null}),
        linkOwnership: async () => undefined,
        ...overrides,
    };
}

test("release resets a user's claimed machine before clearing ownership and auditing", async () => {
    const operations: string[] = [];
    const ownershipRows = new Set(["device-001"]);
    const events: Array<{deviceId: string; ownerSub: string; action: string}> = [];
    const store = stubStore({
        get: async () => {
            operations.push("get");
            return claimedRow;
        },
        release: async (deviceId, expectedOwner, status) => {
            operations.push("release");
            assert.equal(status, "claimed");
            ownershipRows.delete(deviceId);
            events.push({deviceId, ownerSub: expectedOwner, action: "release"});
            return {...claimedRow, owner: null};
        },
    });
    const shadow = new FakeShadowDataClient(
        undefined,
        () => operations.push("shadow"),
    );
    const service = new ReleaseService(store, shadow);

    assert.deepEqual(await service.release("device-001", owner), {
        ...claimedRow,
        owner: null,
    });
    assert.deepEqual(operations, ["get", "shadow", "release"]);
    assert.deepEqual(shadow.updates, [
        {thingName: "device-001", desired: {reset: true}},
    ]);
    assert.equal(ownershipRows.size, 0);
    assert.deepEqual(events, [
        {deviceId: "device-001", ownerSub, action: "release"},
    ]);
});

test("release cancels a user's pending reservation without a shadow write", async () => {
    const events: Array<{ownerSub: string; action: string}> = [];
    const store = stubStore({
        get: async () => pendingRow,
        release: async (_deviceId, expectedOwner, status) => {
            assert.equal(status, "pending");
            events.push({ownerSub: expectedOwner, action: "release"});
            return {...pendingRow, owner: null};
        },
    });
    const shadow = new FakeShadowDataClient();
    const service = new ReleaseService(store, shadow);

    assert.deepEqual(await service.release("device-001", owner), {
        ...pendingRow,
        owner: null,
    });
    assert.equal(shadow.updates.length, 0);
    assert.deepEqual(events, [{ownerSub, action: "release"}]);
});

test("release lets an admin clear another owner's machine", async () => {
    let clearedOwner: string | undefined;
    const row = {...claimedRow, owner: otherSub};
    const store = stubStore({
        get: async () => row,
        release: async (_deviceId, expectedOwner) => {
            clearedOwner = expectedOwner;
            return {...row, owner: null};
        },
    });
    const shadow = new FakeShadowDataClient();
    const service = new ReleaseService(store, shadow);

    assert.deepEqual(await service.release("device-001", admin), {
        ...row,
        owner: null,
    });
    assert.equal(clearedOwner, otherSub);
    assert.equal(shadow.updates.length, 1);
});

test("release answers 404 when the onboard row is absent", async () => {
    let mutations = 0;
    const store = stubStore({
        get: async () => undefined,
        release: async () => {
            mutations += 1;
            return pendingRow;
        },
    });
    const shadow = new FakeShadowDataClient();
    const service = new ReleaseService(store, shadow);

    await assert.rejects(
        () => service.release("device-404", owner),
        (error: unknown) =>
            error instanceof NotFoundException
            && error.message === "Device not in the onboard list.",
    );
    assert.equal(mutations, 0);
    assert.equal(shadow.updates.length, 0);
});

test("release answers 403 for another user's row without side effects", async () => {
    let mutations = 0;
    const store = stubStore({
        get: async () => claimedRow,
        release: async () => {
            mutations += 1;
            return {...claimedRow, owner: null};
        },
    });
    const shadow = new FakeShadowDataClient();
    const service = new ReleaseService(store, shadow);

    await assert.rejects(
        () => service.release("device-001", stranger),
        ForbiddenException,
    );
    assert.equal(mutations, 0);
    assert.equal(shadow.updates.length, 0);
});

test("release is idempotent for ownerless claimed and pending rows", async () => {
    for (const status of ["claimed", "pending"] as const) {
        let mutations = 0;
        const row = {...claimedRow, status, owner: null};
        const store = stubStore({
            get: async () => row,
            release: async () => {
                mutations += 1;
                return row;
            },
        });
        const shadow = new FakeShadowDataClient();
        const service = new ReleaseService(store, shadow);

        assert.deepEqual(await service.release("device-001", stranger), row);
        assert.equal(mutations, 0);
        assert.equal(shadow.updates.length, 0);
    }
});

test("release answers 503 without database mutation when the shadow write fails", async () => {
    const operations: string[] = [];
    const store = stubStore({
        get: async () => {
            operations.push("get");
            return claimedRow;
        },
        release: async () => {
            operations.push("release");
            return {...claimedRow, owner: null};
        },
    });
    const shadow = new FakeShadowDataClient(
        new ShadowError("Device shadow is unavailable."),
        () => operations.push("shadow"),
    );
    const service = new ReleaseService(store, shadow);

    await assert.rejects(
        () => service.release("device-001", owner),
        (error: unknown) =>
            error instanceof ServiceUnavailableException
            && error.message === "Device shadow is unavailable.",
    );
    assert.deepEqual(operations, ["get", "shadow"]);
});

test("release validates deviceId before reading storage or IoT", async () => {
    let reads = 0;
    const store = stubStore({
        get: async () => {
            reads += 1;
            return claimedRow;
        },
    });
    const shadow = new FakeShadowDataClient();
    const service = new ReleaseService(store, shadow);

    for (const invalid of [undefined, 42, "", "a/b", "x".repeat(129)]) {
        await assert.rejects(
            () => service.release(invalid, owner),
            BadRequestException,
        );
    }
    assert.equal(reads, 0);
    assert.equal(shadow.updates.length, 0);
});

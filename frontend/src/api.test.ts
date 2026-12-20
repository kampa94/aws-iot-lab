import {beforeEach, afterEach, describe, expect, it, vi} from "vitest";

import {
    NETWORK_ERROR_MESSAGE,
    addOnboardDevice,
    claimDevice,
    completeNewPassword,
    deleteOnboardDevice,
    getAggregate,
    getArchiveAggregate,
    getDevices,
    getHealth,
    getLatest,
    getMaintenance,
    getOnboardList,
    getShadow,
    login,
    register,
    releaseDevice,
    setDesiredState,
    type MaintenanceStatus,
    type OnboardRow,
    type ShadowView,
    type TelemetryItem,
} from "./api";
import {useSession, type Session} from "./composables/useSession";

const telemetryItem: TelemetryItem = {
    deviceId: "device-001",
    timestamp: "2026-12-18T10:00:00.000Z",
    event: "brew",
    state: "ready",
    expiresAt: 1,
};

const onboardRow: OnboardRow = {
    deviceId: "device-001",
    status: "pending",
    owner: null,
    createdAt: "2026-12-18T10:00:00.000Z",
    claimedAt: null,
};

const shadow: ShadowView = {
    desired: null,
    reported: null,
    version: null,
    timestamp: null,
};

function session(idToken = "id-token"): Session {
    return {
        user: {email: "user@example.com", groups: ["users"]},
        tokens: {idToken, accessToken: "access-token", refreshToken: "refresh-token"},
    };
}

function jsonResponse(body: unknown, status = 200): Response {
    return {
        status,
        ok: status >= 200 && status < 300,
        statusText: status >= 400 ? "Request failed" : "OK",
        json: () => Promise.resolve(body),
    } as unknown as Response;
}

let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

function requestCall(index: number): {path: string; init: RequestInit | undefined} {
    const call = fetchMock.mock.calls[index];
    if (call === undefined) {
        throw new Error(`Missing fetch call ${index}`);
    }
    return {path: String(call[0]), init: call[1]};
}

function requestHeaders(index: number): Readonly<Record<string, string>> {
    return requestCall(index).init?.headers as Readonly<Record<string, string>>;
}

describe("api", () => {
    beforeEach(() => {
        useSession().clearSession();
        fetchMock = vi.fn<typeof fetch>();
        vi.stubGlobal("fetch", fetchMock);
    });

    afterEach(() => {
        useSession().clearSession();
        vi.unstubAllGlobals();
    });

    it("requests health and returns the success ApiResult shape", async () => {
        fetchMock.mockResolvedValue(jsonResponse({status: "ok"}));

        const result = await getHealth();

        expect(result).toEqual({ok: true, data: {status: "ok"}});
        expect(requestCall(0).path).toBe("/api/health");
        expect(requestCall(0).init?.method).toBe("GET");
        expect(requestHeaders(0)).toEqual({Accept: "application/json"});
    });

    it("returns the error ApiResult shape and does not refresh auth routes", async () => {
        fetchMock.mockResolvedValue(jsonResponse({message: "Credenziali non valide."}, 401));

        const result = await login("user@example.com", "wrong-password");

        expect(result).toEqual({
            kind: "error",
            error: {status: 401, message: "Credenziali non valide."},
        });
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(requestCall(0).path).toBe("/api/auth/login");
        expect(requestHeaders(0)).not.toHaveProperty("Authorization");
    });

    it("maps network failures to the network ApiResult", async () => {
        fetchMock.mockRejectedValue(new TypeError("offline"));

        const result = await getHealth();

        expect(result).toEqual({
            ok: false,
            error: {status: 0, message: NETWORK_ERROR_MESSAGE},
        });
    });

    it("uses auth paths and request payloads without changing them", async () => {
        const authenticated = {
            user: session().user,
            tokens: session().tokens,
        };
        fetchMock
            .mockResolvedValueOnce(jsonResponse(authenticated))
            .mockResolvedValueOnce(jsonResponse(authenticated))
            .mockResolvedValueOnce(jsonResponse({email: "user@example.com"}));

        const loginResult = await login("user@example.com", "password");
        const passwordResult = await completeNewPassword(
            "user@example.com",
            "challenge-session",
            "new-password",
        );
        const registerResult = await register("user@example.com", "password");

        expect(loginResult).toEqual({kind: "authenticated", session: authenticated});
        expect(passwordResult).toEqual({ok: true, data: authenticated});
        expect(registerResult).toEqual({ok: true, data: {email: "user@example.com"}});
        expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
            "/api/auth/login",
            "/api/auth/new-password",
            "/api/auth/register",
        ]);
        expect(JSON.parse(String(requestCall(0).init?.body))).toEqual({
            email: "user@example.com",
            password: "password",
        });
        expect(JSON.parse(String(requestCall(1).init?.body))).toEqual({
            email: "user@example.com",
            session: "challenge-session",
            newPassword: "new-password",
        });
        expect(JSON.parse(String(requestCall(2).init?.body))).toEqual({
            email: "user@example.com",
            password: "password",
        });
    });

    it("attaches bearer auth and encodes device path segments", async () => {
        useSession().setSession(session());
        fetchMock.mockResolvedValue(jsonResponse(telemetryItem));

        await getLatest("device /001");

        expect(requestCall(0).path).toBe("/api/devices/device%20%2F001/latest");
        expect(requestHeaders(0)).toMatchObject({Authorization: "Bearer id-token"});
    });

    it("releases a device with bearer auth and returns the onboard row", async () => {
        useSession().setSession(session());
        const releasedRow: OnboardRow = {
            ...onboardRow,
            status: "claimed",
            claimedAt: "2026-12-18T10:00:00.000Z",
        };
        fetchMock.mockResolvedValue(jsonResponse(releasedRow));

        const result = await releaseDevice("device /001");

        expect(result).toEqual({ok: true, data: releasedRow});
        expect(requestCall(0).path).toBe("/api/devices/device%20%2F001/release");
        expect(requestCall(0).init?.method).toBe("POST");
        expect(requestCall(0).init?.body).toBeUndefined();
        expect(requestHeaders(0)).toMatchObject({Authorization: "Bearer id-token"});
    });

    it("passes through release errors", async () => {
        useSession().setSession(session());
        fetchMock.mockResolvedValue(jsonResponse({message: "IoT non raggiungibile"}, 503));

        const result = await releaseDevice("device-001");

        expect(result).toEqual({
            ok: false,
            error: {status: 503, message: "IoT non raggiungibile"},
        });
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("keeps aggregate, shadow, desired and claim paths and payloads", async () => {
        useSession().setSession(session());
        fetchMock
            .mockResolvedValueOnce(jsonResponse({buckets: []}))
            .mockResolvedValueOnce(jsonResponse(shadow))
            .mockResolvedValueOnce(jsonResponse(shadow))
            .mockResolvedValueOnce(
                jsonResponse({deviceId: "device-001", status: "claimed", owner: "sub-1"}),
            );

        await getAggregate("device-001", "2026-12-17T00:00:00.000Z", "2026-12-18T00:00:00.000Z", 60);
        await getShadow("device-001");
        await setDesiredState("device-001", {power: "on", waterMl: 900});
        await claimDevice("device-001");

        expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
            "/api/devices/device-001/telemetry/aggregate?from=2026-12-17T00%3A00%3A00.000Z&to=2026-12-18T00%3A00%3A00.000Z&bucket=60",
            "/api/devices/device-001/shadow",
            "/api/devices/device-001/shadow/desired",
            "/api/devices/device-001/claim",
        ]);
        expect(requestCall(2).init?.method).toBe("PUT");
        expect(JSON.parse(String(requestCall(2).init?.body))).toEqual({power: "on", waterMl: 900});
        expect(requestCall(3).init?.method).toBe("POST");
        for (let index = 0; index < 4; index += 1) {
            expect(requestHeaders(index)).toMatchObject({Authorization: "Bearer id-token"});
        }
    });

    it("keeps archive and maintenance paths with bearer auth", async () => {
        useSession().setSession(session());
        const maintenance: MaintenanceStatus = {
            deviceId: "device-001",
            asOf: "2026-12-18T10:00:00.000Z",
            counters: {
                espressosBrewed: 12,
                boilerOnMs: 3_600_000,
                waterPumpedMlTotal: 360,
                brewsSinceDescale: 3,
            },
            warnings: ["descale_due"],
        };
        fetchMock
            .mockResolvedValueOnce(jsonResponse({buckets: []}))
            .mockResolvedValueOnce(jsonResponse(maintenance));

        await getArchiveAggregate("device-001", "2026-11-18T00:00:00.000Z", "2026-12-18T00:00:00.000Z", 3600);
        const result = await getMaintenance("device-001");

        expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
            "/api/devices/device-001/telemetry/archive?from=2026-11-18T00%3A00%3A00.000Z&to=2026-12-18T00%3A00%3A00.000Z&bucket=3600",
            "/api/devices/device-001/maintenance",
        ]);
        expect(result).toEqual({ok: true, data: maintenance});
        for (let index = 0; index < 2; index += 1) {
            expect(requestHeaders(index)).toMatchObject({Authorization: "Bearer id-token"});
        }
    });

    it("sends a one-shot descale in the desired body", async () => {
        useSession().setSession(session());
        fetchMock.mockResolvedValueOnce(jsonResponse(shadow));

        await setDesiredState("device-001", {descale: true});

        expect(requestCall(0).path).toBe("/api/devices/device-001/shadow/desired");
        expect(JSON.parse(String(requestCall(0).init?.body))).toEqual({descale: true});
        expect(requestHeaders(0)).toMatchObject({Authorization: "Bearer id-token"});
    });

    it("normalizes the onboard rows array to an items view model", async () => {
        useSession().setSession(session());
        fetchMock.mockResolvedValue(jsonResponse([onboardRow]));

        const result = await getOnboardList();

        expect(result).toEqual({ok: true, data: {items: [onboardRow]}});
        expect(requestCall(0).path).toBe("/api/onboard-list");
        expect(requestHeaders(0)).toMatchObject({Authorization: "Bearer id-token"});
    });

    it("keeps device and onboard mutation paths and methods", async () => {
        useSession().setSession(session());
        fetchMock
            .mockResolvedValueOnce(jsonResponse({items: []}))
            .mockResolvedValueOnce(jsonResponse(onboardRow))
            .mockResolvedValueOnce(jsonResponse(undefined, 204));

        await getDevices();
        await addOnboardDevice("device-001");
        const deleted = await deleteOnboardDevice("device /001");

        expect(deleted).toEqual({ok: true, data: undefined});
        expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
            "/api/devices",
            "/api/onboard-list",
            "/api/onboard-list/device%20%2F001",
        ]);
        expect(requestCall(1).init?.method).toBe("POST");
        expect(JSON.parse(String(requestCall(1).init?.body))).toEqual({deviceId: "device-001"});
        expect(requestCall(2).init?.method).toBe("DELETE");
        for (let index = 0; index < 3; index += 1) {
            expect(requestHeaders(index)).toMatchObject({Authorization: "Bearer id-token"});
        }
    });

    it("shares one refresh across parallel 401 responses and retries with new auth", async () => {
        useSession().setSession(session("old-id"));
        fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
            const path = String(input);
            if (path === "/api/auth/refresh") {
                return Promise.resolve(jsonResponse({
                    user: {email: "user@example.com", groups: ["users"]},
                    tokens: {
                        idToken: "new-id",
                        accessToken: "new-access",
                        refreshToken: "new-refresh",
                    },
                }));
            }
            const headers = init?.headers as Readonly<Record<string, string>>;
            if (headers.Authorization === "Bearer old-id") {
                return Promise.resolve(jsonResponse({message: "Expired"}, 401));
            }
            return Promise.resolve(jsonResponse(path === "/api/devices" ? {items: []} : telemetryItem));
        });

        const [latestResult, devicesResult] = await Promise.all([
            getLatest("device-001"),
            getDevices(),
        ]);

        expect(latestResult).toEqual({ok: true, data: telemetryItem});
        expect(devicesResult).toEqual({ok: true, data: {items: []}});
        const refreshCalls = fetchMock.mock.calls.filter(
            (call) => String(call[0]) === "/api/auth/refresh",
        );
        expect(refreshCalls).toHaveLength(1);
        expect(fetchMock).toHaveBeenCalledTimes(5);
        expect(JSON.parse(String(refreshCalls[0]?.[1]?.body))).toEqual({refreshToken: "refresh-token"});
        const retryCalls = fetchMock.mock.calls.filter((call) => {
            const headers = call[1]?.headers as Readonly<Record<string, string>>;
            return headers.Authorization === "Bearer new-id";
        });
        expect(retryCalls.map((call) => String(call[0])).sort()).toEqual([
            "/api/devices",
            "/api/devices/device-001/latest",
        ]);
    });
});

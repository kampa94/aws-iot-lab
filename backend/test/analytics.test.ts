import assert from "node:assert/strict";
import { test } from "node:test";

import {ServiceUnavailableException} from "@nestjs/common";

import type {BackendConfiguration} from "../src/config/configuration";
import {AnalyticsService} from "../src/analytics/analytics.service";
import {AthenaError, type AthenaQueryPort, type AthenaResult} from "../src/analytics/athena-client";

class FakeAthenaPort implements AthenaQueryPort {
    public receivedQueries: string[] = [];
    public executionId = "query-1";
    public result: AthenaResult = {columns: [], rows: []};
    public waitError: Error | undefined;

    public async start(query: string): Promise<string> {
        this.receivedQueries.push(query);
        return this.executionId;
    }

    public async waitUntilFinished(): Promise<void> {
        if (this.waitError !== undefined) {
            throw this.waitError;
        }
    }

    public async results(): Promise<AthenaResult> {
        return this.result;
    }
}

const ARCHIVE = {
    database: "nexpressed_telemetry_archive",
    table: "telemetry",
    resultBucket: "nexpressed-telemetry-archive-1",
};

function configuration(withArchive: boolean): BackendConfiguration {
    return {
        region: "eu-west-1",
        telemetryTable: "nexpressed-telemetry",
        port: 3000,
        cognito: {userPoolId: "pool", clientId: "client"},
        ...(withArchive ? {telemetryArchive: ARCHIVE} : {}),
    } as BackendConfiguration;
}

test("runs the query and maps the archive rows to buckets", async () => {
    const port = new FakeAthenaPort();
    port.result = {
        columns: ["bucket_start", "count", "waterml_avg", "waterml_min", "waterml_max"],
        rows: [
            {
                Data: [
                    {VarCharValue: "2026-12-20 12:00:00.000"},
                    {VarCharValue: "3"},
                    {VarCharValue: "10"},
                    {VarCharValue: "5"},
                    {VarCharValue: "15"},
                ],
            },
        ],
    };
    const service = new AnalyticsService(port, configuration(true));

    const response = await service.archiveAggregate(
        "device-001",
        "2026-12-20T00:00:00.000Z",
        "2026-12-21T00:00:00.000Z",
        "3600",
    );

    assert.equal(port.receivedQueries.length, 1);
    assert.match(port.receivedQueries[0] as string, /deviceid = 'device-001'/);
    assert.deepEqual(response.buckets, [
        {
            bucketStart: "2026-12-20T12:00:00.000Z",
            count: 3,
            waterMl: {avg: 10, min: 5, max: 15},
        },
    ]);
});

test("an unconfigured archive answers 503 without touching Athena", async () => {
    const port = new FakeAthenaPort();
    const service = new AnalyticsService(port, configuration(false));

    await assert.rejects(
        () =>
            service.archiveAggregate(
                "device-001",
                "2026-12-20T00:00:00.000Z",
                "2026-12-21T00:00:00.000Z",
                "3600",
            ),
        ServiceUnavailableException,
    );
    assert.equal(port.receivedQueries.length, 0);
});

test("an Athena failure answers 503 with the engine reason", async () => {
    const port = new FakeAthenaPort();
    port.waitError = new AthenaError("Telemetry archive query FAILED: boom.");
    const service = new AnalyticsService(port, configuration(true));

    await assert.rejects(
        () =>
            service.archiveAggregate(
                "device-001",
                "2026-12-20T00:00:00.000Z",
                "2026-12-21T00:00:00.000Z",
                "3600",
            ),
        (error: unknown) =>
            error instanceof ServiceUnavailableException
            && error.message.includes("FAILED: boom."),
    );
});

test("invalid request parameters never reach Athena", async () => {
    const port = new FakeAthenaPort();
    const service = new AnalyticsService(port, configuration(true));

    await assert.rejects(
        () =>
            service.archiveAggregate(
                "",
                "2026-12-20T00:00:00.000Z",
                "2026-12-21T00:00:00.000Z",
                "3600",
            ),
        /deviceId must be a non-empty string/,
    );
    await assert.rejects(
        () =>
            service.archiveAggregate(
                "device-001",
                "2026-12-21T00:00:00.000Z",
                "2026-12-20T00:00:00.000Z",
                "3600",
            ),
        /from must be less than or equal to/,
    );
    await assert.rejects(
        () =>
            service.archiveAggregate(
                "device-001",
                "2026-12-20T00:00:00.000Z",
                "2026-12-21T00:00:00.000Z",
                undefined,
            ),
        /bucket is required/,
    );
    assert.equal(port.receivedQueries.length, 0);
});

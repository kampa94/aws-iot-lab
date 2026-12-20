import assert from "node:assert/strict";
import { test } from "node:test";

import {NotFoundException, ServiceUnavailableException} from "@nestjs/common";

import {parseMaintenance} from "../src/lib/maintenance";
import type {BackendConfiguration} from "../src/config/configuration";
import type {DynamoService} from "../src/dynamo/dynamo.service";
import {DynamoError} from "../src/dynamo/dynamo.service";
import type {Page} from "../src/lib/paginate";
import {TelemetryService} from "../src/telemetry/telemetry.service";

class FakeDynamo {
    public pages: Page<Record<string, unknown>, Record<string, string>>[] = [];
    public error: Error | undefined;

    public async queryPage(): Promise<
        Page<Record<string, unknown>, Record<string, string>>
    > {
        if (this.error !== undefined) {
            throw this.error;
        }
        return this.pages[0] ?? {items: []};
    }
}

function createService(fake: FakeDynamo): TelemetryService {
    const configuration = {
        region: "eu-west-1",
        telemetryTable: "nexpressed-telemetry",
        port: 3000,
    } as BackendConfiguration;
    return new TelemetryService(
        fake as unknown as DynamoService,
        configuration,
    );
}

test("normalizes the maintenance fields of a current telemetry item", () => {
    const status = parseMaintenance("device-001", {
        deviceId: "device-001",
        timestamp: "2026-12-20T12:00:00.000Z",
        espressosBrewed: 12,
        boilerOnMs: 3600_000,
        waterPumpedMlTotal: 360,
        brewsSinceDescale: 3,
        warnings: ["descale_due"],
    });

    assert.deepEqual(status, {
        deviceId: "device-001",
        asOf: "2026-12-20T12:00:00.000Z",
        counters: {
            espressosBrewed: 12,
            boilerOnMs: 3600_000,
            waterPumpedMlTotal: 360,
            brewsSinceDescale: 3,
        },
        warnings: ["descale_due"],
    });
});

test("items written before maintenance counters default to zero", () => {
    const status = parseMaintenance("device-001", {
        timestamp: "2026-11-01T08:00:00.000Z",
        espressosBrewed: 5,
    });

    assert.deepEqual(status.counters, {
        espressosBrewed: 5,
        boilerOnMs: 0,
        waterPumpedMlTotal: 0,
        brewsSinceDescale: 0,
    });
    assert.deepEqual(status.warnings, []);
});

test("malformed values fall back instead of failing the read", () => {
    const status = parseMaintenance("device-001", {
        timestamp: 12345,
        espressosBrewed: "many",
        boilerOnMs: -5,
        waterPumpedMlTotal: Number.NaN,
        brewsSinceDescale: 1.5,
        warnings: "descale_due",
    });

    assert.equal(status.asOf, "");
    assert.deepEqual(status.counters, {
        espressosBrewed: 0,
        boilerOnMs: 0,
        waterPumpedMlTotal: 0,
        brewsSinceDescale: 1.5,
    });
    assert.deepEqual(status.warnings, []);
});

test("unknown warning codes are dropped, known ones kept once", () => {
    const status = parseMaintenance("device-001", {
        warnings: [
            "descale_due",
            "not_a_warning",
            "boiler_service_due",
            "descale_due",
        ],
    });

    assert.deepEqual(status.warnings, [
        "descale_due",
        "boiler_service_due",
        "descale_due",
    ]);
});

test("the maintenance endpoint reads the latest telemetry and normalizes it", async () => {
    const fake = new FakeDynamo();
    fake.pages = [
        {
            items: [
                {
                    deviceId: "device-001",
                    timestamp: "2026-12-20T12:00:00.000Z",
                    espressosBrewed: 9,
                    boilerOnMs: 1000,
                    waterPumpedMlTotal: 270,
                    brewsSinceDescale: 9,
                    warnings: ["descale_due"],
                },
            ],
        },
    ];
    const status = await createService(fake).maintenance("device-001");

    assert.deepEqual(status, {
        deviceId: "device-001",
        asOf: "2026-12-20T12:00:00.000Z",
        counters: {
            espressosBrewed: 9,
            boilerOnMs: 1000,
            waterPumpedMlTotal: 270,
            brewsSinceDescale: 9,
        },
        warnings: ["descale_due"],
    });
});

test("the maintenance endpoint answers 404 for a device without telemetry", async () => {
    const fake = new FakeDynamo();
    fake.pages = [{items: []}];

    await assert.rejects(
        () => createService(fake).maintenance("device-001"),
        (error: unknown) =>
            error instanceof NotFoundException
            && /No telemetry found for device "device-001"/.test(error.message),
    );
});

test("a DynamoDB failure answers 503 from the single translation point", async () => {
    const fake = new FakeDynamo();
    fake.error = new DynamoError("Telemetry storage is unavailable.");

    await assert.rejects(
        () => createService(fake).maintenance("device-001"),
        ServiceUnavailableException,
    );
});

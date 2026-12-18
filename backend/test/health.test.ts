import assert from "node:assert/strict";
import {test} from "node:test";

import {Logger, ServiceUnavailableException,} from "@nestjs/common";

import type {BackendConfiguration} from "../src/config/configuration";
import {DynamoError, DynamoService,} from "../src/dynamo/dynamo.service";
import {HealthController} from "../src/health/health.controller";

Logger.overrideLogger(false);

const configuration: BackendConfiguration = Object.freeze({
    region: "eu-west-1",
    telemetryTable: "nexpressed-telemetry",
    port: 3000,
});

class FakeDynamoService extends DynamoService {
    public calls = 0;
    public fail = false;

    public constructor() {
        super(configuration);
    }

    public override async describeTable(): Promise<void> {
        this.calls += 1;
        if (this.fail) {
            throw new DynamoError(
                "Telemetry storage is unavailable: DynamoDB DescribeTable failed.",
            );
        }
    }
}

test("health is liveness-only and health/details runs the DynamoDB check", async () => {
    const dynamo = new FakeDynamoService();
    const controller = new HealthController(dynamo);

    assert.deepEqual(controller.health(), {status: "ok"});
    assert.equal(dynamo.calls, 0);

    assert.deepEqual(await controller.details(), {
        status: "ok",
        checks: {dynamodb: "ok"},
    });
    assert.equal(dynamo.calls, 1);
});

test("health/details maps a DynamoDB failure to the 503 contract", async () => {
    const dynamo = new FakeDynamoService();
    dynamo.fail = true;
    const controller = new HealthController(dynamo);
    await assert.rejects(
        () => controller.details(),
        (error: unknown) =>
            error instanceof ServiceUnavailableException
            && error.message
                === "Telemetry storage is unavailable: DynamoDB DescribeTable failed.",
    );
    assert.equal(dynamo.calls, 1);
});

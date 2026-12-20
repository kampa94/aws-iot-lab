import assert from "node:assert/strict";
import {test} from "node:test";

import {
    BadRequestException,
    Logger,
    NotFoundException,
    ServiceUnavailableException,
} from "@nestjs/common";

import type {BackendConfiguration} from "../src/config/configuration";
import {parseDesiredState} from "../src/shadow/desired-state";
import {
    AwsShadowDataClient,
    ShadowError,
    ShadowNotFoundError,
    type ShadowDataClient,
    type ShadowView,
} from "../src/shadow/shadow-data.client";
import {ShadowService} from "../src/shadow/shadow.service";
import {ValidationError} from "../src/lib/validate";

Logger.overrideLogger(false);

const disabledConfiguration: BackendConfiguration = Object.freeze({
    region: "eu-west-1",
    telemetryTable: "nexpressed-telemetry",
    port: 3000,
});

const shadowView: ShadowView = Object.freeze({
    desired: {power: "on"},
    reported: {state: "ready", waterMl: 750},
    version: 3,
    timestamp: 1_762_000_000,
});

class FakeShadowDataClient implements ShadowDataClient {
    public lastUpdate: {thingName: string; desired: object} | undefined;

    public constructor(
        private readonly behavior: (thingName: string) => Promise<ShadowView>,
    ) {
    }

    public async getShadow(thingName: string): Promise<ShadowView> {
        return this.behavior(thingName);
    }

    public async updateShadow(
        thingName: string,
        desired: object,
    ): Promise<ShadowView> {
        this.lastUpdate = {thingName, desired};
        return this.behavior(thingName);
    }
}

test("parseDesiredState accepts whitelisted fields and rejects the rest", () => {
    assert.deepEqual(
        parseDesiredState({power: "on", waterMl: 500, coffeeG: 100, brew: true}),
        {power: "on", waterMl: 500, coffeeG: 100, brew: true},
    );
    assert.deepEqual(parseDesiredState({power: "off"}), {power: "off"});
    assert.deepEqual(parseDesiredState({waterMl: 0}), {waterMl: 0});
    assert.deepEqual(parseDesiredState({coffeeG: 250}), {coffeeG: 250});
    assert.deepEqual(parseDesiredState({brew: true}), {brew: true});
    assert.deepEqual(parseDesiredState({reset: true}), {reset: true});
    assert.deepEqual(parseDesiredState({descale: true}), {descale: true});

    for (const invalid of [
        undefined,
        null,
        42,
        [],
        {},
        {mode: "eco"},
        {power: "up"},
        {waterMl: 1.5},
        {waterMl: -1},
        {coffeeG: Number.MAX_SAFE_INTEGER + 1},
        {brew: false},
        {reset: false},
        {reset: "x"},
        {descale: false},
        {descale: "yes"},
    ]) {
        assert.throws(
            () => parseDesiredState(invalid),
            ValidationError,
            `expected rejection for ${JSON.stringify(invalid)}`,
        );
    }
});

test("ShadowService returns the shadow view for a device", async () => {
    const service = new ShadowService(
        new FakeShadowDataClient(async () => shadowView),
    );
    assert.deepEqual(await service.shadow("device-001"), shadowView);
});

test("ShadowService maps client errors to HTTP exceptions", async () => {
    const notFound = new ShadowService(
        new FakeShadowDataClient(async (thingName) => {
            throw new ShadowNotFoundError(
                `No shadow found for device "${thingName}".`,
            );
        }),
    );
    await assert.rejects(
        notFound.shadow("device-001"),
        (error: unknown) =>
            error instanceof NotFoundException
            && error.message === 'No shadow found for device "device-001".',
    );

    const unavailable = new ShadowService(
        new FakeShadowDataClient(async () => {
            throw new ShadowError("Device shadow API is disabled.");
        }),
    );
    await assert.rejects(
        unavailable.shadow("device-001"),
        (error: unknown) =>
            error instanceof ServiceUnavailableException
            && error.message === "Device shadow API is disabled.",
    );

    const service = new ShadowService(
        new FakeShadowDataClient(async () => shadowView),
    );
    await assert.rejects(
        service.shadow(42),
        (error: unknown) =>
            error instanceof BadRequestException
            && error.message === "deviceId must be a non-empty string.",
    );
});

test("ShadowService validates the desired body before calling the client", async () => {
    const client = new FakeShadowDataClient(async () => shadowView);
    const service = new ShadowService(client);

    const updated = await service.updateDesired(
        "device-001",
        {power: "on", waterMl: 500},
    );
    assert.deepEqual(updated, shadowView);
    assert.deepEqual(client.lastUpdate, {
        thingName: "device-001",
        desired: {power: "on", waterMl: 500},
    });

    await assert.rejects(
        service.updateDesired("device-001", {mode: "eco"}),
        BadRequestException,
    );
    await assert.rejects(
        service.updateDesired("device-001", {brew: false}),
        BadRequestException,
    );
});

test("AwsShadowDataClient fails closed without IOT_DATA_ENDPOINT", async () => {
    const client = new AwsShadowDataClient(disabledConfiguration);
    await assert.rejects(
        client.getShadow("device-001"),
        (error: unknown) =>
            error instanceof ShadowError
            && error.message
                === "Device shadow API is disabled: IOT_DATA_ENDPOINT is not configured.",
    );
    await assert.rejects(
        client.updateShadow("device-001", {power: "on"}),
        (error: unknown) =>
            error instanceof ShadowError
            && error.message
                === "Device shadow API is disabled: IOT_DATA_ENDPOINT is not configured.",
    );
});

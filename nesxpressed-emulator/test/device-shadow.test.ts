import assert from "node:assert/strict";
import { test } from "node:test";

import { CoffeeService } from "../src/application/coffee-service";
import type { Clock } from "../src/clock";
import { CoffeeMachine } from "../src/domain/coffee-machine";
import {
  AwsIotDeviceShadow,
  type DesiredDelta,
  parseShadowDelta,
  reportedFromSnapshot,
  type ShadowClientPort,
  type ShadowDeltaEvent,
  type ShadowDeltaStream,
  type ShadowGetResult,
} from "../src/shadow/device-shadow";
import type { Telemetry, TelemetryPublisher } from "../src/telemetry/telemetry";
import type { MachineSnapshot } from "../src/domain/coffee-machine";
import type { mqtt } from "aws-iot-device-sdk-v2";

const machineConfiguration = {
  ambientTemperatureC: 20,
  targetTemperatureC: 93,
  heatingRateCPerSecond: 10,
  waterCapacityMl: 1000,
  coffeeCapacityG: 250,
  initialWaterMl: 750,
  initialCoffeeG: 200,
  recipe: { waterMl: 30, coffeeG: 8, durationMs: 3000 },
};

const fixedNow = new Date("2026-12-11T12:00:00.000Z");

/** The fake client factory ignores the connection, so any value works. */
const CONNECTION = {} as unknown as mqtt.MqttClientConnection;

class FakeClock implements Clock {
  public now(): Date {
    return fixedNow;
  }
}

class RecordingPublisher implements TelemetryPublisher {
  public readonly telemetry: Telemetry[] = [];

  public publish(telemetry: Telemetry): void {
    this.telemetry.push(telemetry);
  }
}

class FakeDeltaStream implements ShadowDeltaStream {
  public opened = false;
  public closed = false;

  public constructor(
    private readonly listeners: Array<
      (event: { message: ShadowDeltaEvent }) => void
    >,
  ) {
  }

  public open(): void {
    this.opened = true;
  }

  public close(): void {
    this.closed = true;
  }

  public on(
    _event: "incomingPublish",
    listener: (event: { message: ShadowDeltaEvent }) => void,
  ): void {
    this.listeners.push(listener);
  }

  public emit(message: ShadowDeltaEvent): void {
    for (const listener of this.listeners) {
      listener({ message });
    }
  }
}

class FakeShadowClientPort implements ShadowClientPort {
  public readonly updates: Array<{ thingName: string; state: object }> = [];
  public deltaStream: FakeDeltaStream | undefined;
  public getShadowResult: ShadowGetResult | undefined;
  public getShadowError: Error | undefined;
  public closed = false;
  private readonly listeners: Array<
    (event: { message: ShadowDeltaEvent }) => void
  > = [];

  public async getShadow(
    _request: { thingName: string },
  ): Promise<ShadowGetResult> {
    if (this.getShadowError !== undefined) {
      throw this.getShadowError;
    }
    return this.getShadowResult ?? {};
  }

  public async updateShadow(request: {
    thingName: string;
    state: object;
  }): Promise<unknown> {
    this.updates.push({ thingName: request.thingName, state: request.state });
    return {};
  }

  public createDeltaStream(_config: { thingName: string }): ShadowDeltaStream {
    this.deltaStream = new FakeDeltaStream(this.listeners);
    return this.deltaStream;
  }

  public close(): void {
    this.closed = true;
  }
}

interface ShadowHarness {
  readonly shadow: AwsIotDeviceShadow;
  readonly port: FakeShadowClientPort;
  readonly service: CoffeeService;
  readonly publisher: RecordingPublisher;
  readonly errors: string[];
}

async function flush(): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
}

function createHarness(): ShadowHarness {
  const machine = new CoffeeMachine(machineConfiguration);
  const publisher = new RecordingPublisher();
  const service = new CoffeeService(machine, publisher, new FakeClock());
  const port = new FakeShadowClientPort();
  const errors: string[] = [];
  const shadow = new AwsIotDeviceShadow({
    thingName: "device-001",
    service,
    clock: new FakeClock(),
    writeErr: (text) => {
      errors.push(text);
    },
    createClientPort: () => port,
  });
  return { shadow, port, service, publisher, errors };
}

function lastUpdate(
  port: FakeShadowClientPort,
): Record<string, unknown> {
  const update = port.updates[port.updates.length - 1];
  if (update === undefined) {
    throw new Error("expected at least one shadow update");
  }
  return update.state as Record<string, unknown>;
}

test("parseShadowDelta picks whitelisted fields and ignores the rest", () => {
  const delta: DesiredDelta = parseShadowDelta({
    power: "on",
    waterMl: 900,
    coffeeG: 240,
    brew: true,
    mode: "eco",
  });
  assert.deepEqual(delta, {
    power: "on",
    waterMl: 900,
    coffeeG: 240,
    brew: true,
  });

  assert.deepEqual(parseShadowDelta({ power: "up", brew: "yes" }), {});
  assert.deepEqual(parseShadowDelta("junk"), {});
  assert.deepEqual(parseShadowDelta(undefined), {});
});

test("reportedFromSnapshot mirrors the machine snapshot", () => {
  const snapshot: Readonly<MachineSnapshot> = {
    state: "ready",
    waterMl: 750,
    coffeeG: 200,
    temperatureC: 93,
    espressosBrewed: 3,
    remainingBrewTimeMs: 0,
  };
  assert.deepEqual(reportedFromSnapshot(snapshot), {
    state: "ready",
    waterMl: 750,
    coffeeG: 200,
    temperatureC: 93,
    espressosBrewed: 3,
    remainingBrewTimeMs: 0,
  });
});

test("attach publishes the initial snapshot and subscribes to deltas", async () => {
  const harness = createHarness();
  harness.shadow.attach(CONNECTION);
  await flush();

  assert.equal(harness.port.deltaStream?.opened, true);
  assert.equal(harness.port.updates.length, 1);
  assert.deepEqual(lastUpdate(harness.port), {
    reported: {
      state: "off",
      waterMl: 750,
      coffeeG: 200,
      temperatureC: 20,
      espressosBrewed: 0,
      remainingBrewTimeMs: 0,
      updatedAt: fixedNow.toISOString(),
    },
  });
});

test("a power delta powers the machine on and reports heating", async () => {
  const harness = createHarness();
  harness.shadow.attach(CONNECTION);
  await flush();

  harness.port.deltaStream?.emit({ state: { power: "on" } });
  await flush();

  assert.equal(harness.service.snapshot().state, "heating");
  const update = lastUpdate(harness.port) as {
    reported: Record<string, unknown>;
  };
  assert.equal(update.reported.state, "heating");
});

test("a water delta refills the tank up to the desired target", async () => {
  const harness = createHarness();
  harness.shadow.attach(CONNECTION);
  await flush();

  harness.port.deltaStream?.emit({ state: { waterMl: 900 } });
  await flush();

  assert.equal(harness.service.snapshot().waterMl, 900);
  assert.equal(
    harness.publisher.telemetry.at(-1)?.event,
    "water_refilled",
  );
});

test("a brew delta consumes the one-shot flag and clears it", async () => {
  const harness = createHarness();
  harness.shadow.attach(CONNECTION);
  await flush();

  harness.port.deltaStream?.emit({ state: { brew: true } });
  await flush();

  assert.equal(harness.service.snapshot().espressosBrewed, 1);
  const update = lastUpdate(harness.port) as {
    desired: Record<string, unknown>;
    reported: Record<string, unknown>;
  };
  assert.deepEqual(update.desired, { brew: null });
  assert.equal(update.reported.state, "ready");
  assert.equal(update.reported.espressosBrewed, 1);
});

test("a refused delta warns and skips a duplicate report", async () => {
  const harness = createHarness();
  harness.shadow.attach(CONNECTION);
  await flush();
  const updatesBefore = harness.port.updates.length;

  // 2000 ml exceeds the 1000 ml tank: the domain refuses the refill and the
  // snapshot stays unchanged, so no report must be published (loop guard).
  harness.port.deltaStream?.emit({ state: { waterMl: 2000 } });
  await flush();

  assert.equal(harness.service.snapshot().waterMl, 750);
  assert.ok(
    harness.errors.some((text) => text.includes("refillWater refused")),
    `expected a refusal warning, got: ${JSON.stringify(harness.errors)}`,
  );
  assert.equal(harness.port.updates.length, updatesBefore);
});

test("a missing cloud shadow still reports the initial snapshot", async () => {
  const harness = createHarness();
  harness.port.getShadowError = new Error("no shadow document");
  harness.shadow.attach(CONNECTION);
  await flush();

  assert.ok(
    harness.errors.some((text) => text.includes("shadow resync skipped")),
  );
  assert.equal(harness.port.updates.length, 1);
});

test("close releases the delta stream and the shadow client", async () => {
  const harness = createHarness();
  harness.shadow.attach(CONNECTION);
  await flush();

  harness.shadow.close();

  assert.equal(harness.port.deltaStream?.closed, true);
  assert.equal(harness.port.closed, true);
});

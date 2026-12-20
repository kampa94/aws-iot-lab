import assert from "node:assert/strict";
import { test } from "node:test";

import { CoffeeService } from "../src/application/coffee-service";
import type { Clock } from "../src/clock";
import {
  CoffeeMachine,
  type MachineConfiguration,
  type MachineSnapshot,
} from "../src/domain/coffee-machine";
import { DomainError } from "../src/domain/errors";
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
  maintenance: { descaleBrews: 200, boilerServiceHours: 1000 },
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

function createHarness(
  configuration: MachineConfiguration = machineConfiguration,
): ShadowHarness {
  const machine = new CoffeeMachine(configuration);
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

function reportedOf(port: FakeShadowClientPort): Record<string, unknown> {
  const reported = lastUpdate(port).reported;
  if (typeof reported !== "object" || reported === null) {
    throw new Error("expected the last shadow update to include reported");
  }
  return reported as Record<string, unknown>;
}

test("parseShadowDelta picks whitelisted fields and ignores the rest", () => {
  const delta: DesiredDelta = parseShadowDelta({
    power: "on",
    waterMl: 900,
    coffeeG: 240,
    brew: true,
    reset: true,
    descale: true,
    mode: "eco",
  });
  assert.deepEqual(delta, {
    power: "on",
    waterMl: 900,
    coffeeG: 240,
    brew: true,
    reset: true,
    descale: true,
  });

  assert.deepEqual(
    parseShadowDelta({ power: "up", brew: "yes", reset: "yes", descale: "yes" }),
    {},
  );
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
    boilerOnMs: 5000,
    waterPumpedMlTotal: 90,
    brewsSinceDescale: 3,
  };
  assert.deepEqual(reportedFromSnapshot(snapshot), {
    state: "ready",
    waterMl: 750,
    coffeeG: 200,
    temperatureC: 93,
    espressosBrewed: 3,
    remainingBrewTimeMs: 0,
    boilerOnMs: 5000,
    waterPumpedMlTotal: 90,
    brewsSinceDescale: 3,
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
      boilerOnMs: 0,
      waterPumpedMlTotal: 0,
      brewsSinceDescale: 0,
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
  assert.equal(harness.port.updates.length, 2);
  const update = lastUpdate(harness.port) as {
    desired: Record<string, unknown>;
    reported: Record<string, unknown>;
  };
  assert.deepEqual(update.desired, { brew: null });
  assert.equal(update.reported.state, "ready");
  assert.equal(update.reported.espressosBrewed, 1);
});

test("a descale delta clears the one-shot flag and restarts the counter", async () => {
  const harness = createHarness();
  harness.service.brew();
  harness.shadow.attach(CONNECTION);
  await flush();

  harness.port.deltaStream?.emit({ state: { descale: true } });
  await flush();

  assert.equal(harness.service.snapshot().brewsSinceDescale, 0);
  assert.equal(harness.service.snapshot().espressosBrewed, 1);
  assert.equal(
    harness.publisher.telemetry.at(-1)?.event,
    "descale_completed",
  );
  const update = lastUpdate(harness.port) as {
    desired: Record<string, unknown>;
    reported: Record<string, unknown>;
  };
  assert.deepEqual(update.desired, { descale: null });
  assert.equal(update.reported.brewsSinceDescale, 0);
  assert.equal(update.reported.espressosBrewed, 1);
});

test("a refused descale delta still clears desired.descale", async () => {
  const harness = createHarness();
  harness.shadow.attach(CONNECTION);
  await flush();

  harness.port.deltaStream?.emit({ state: { descale: true } });
  await flush();

  // Descale on a fresh machine changes nothing except the one-shot.
  assert.deepEqual(lastUpdate(harness.port), { desired: { descale: null } });
});

test("a reset delta resets the machine and clears the one-shot flag", async () => {
  const harness = createHarness();
  harness.service.brew();
  harness.shadow.attach(CONNECTION);
  await flush();

  harness.port.deltaStream?.emit({ state: { reset: true } });
  await flush();

  assert.deepEqual(harness.service.snapshot(), {
    state: "off",
    waterMl: 0,
    coffeeG: 0,
    temperatureC: 20,
    espressosBrewed: 1,
    remainingBrewTimeMs: 0,
    boilerOnMs: 10301,
    waterPumpedMlTotal: 30,
    brewsSinceDescale: 1,
  });
  assert.equal(harness.publisher.telemetry.at(-1)?.event, "factory_reset");
  assert.equal(harness.port.updates.length, 2);
  const update = lastUpdate(harness.port) as {
    desired: unknown;
    reported: Record<string, unknown>;
  };
  assert.equal(update.desired, null);
  assert.equal(update.reported.state, "off");
  assert.equal(update.reported.waterMl, 0);
  assert.equal(update.reported.coffeeG, 0);
  assert.equal(update.reported.espressosBrewed, 1);
});

test("a reset delta wipes stale commands carried in the same delta", async () => {
  const harness = createHarness();
  harness.shadow.attach(CONNECTION);
  await flush();

  harness.port.deltaStream?.emit({
    state: {waterMl: 900, power: "on", reset: true},
  });
  await flush();

  assert.deepEqual(harness.service.snapshot(), {
    state: "off",
    waterMl: 0,
    coffeeG: 0,
    temperatureC: 20,
    espressosBrewed: 0,
    remainingBrewTimeMs: 0,
    boilerOnMs: 0,
    waterPumpedMlTotal: 0,
    brewsSinceDescale: 0,
  });
  const stale = lastUpdate(harness.port) as {
    desired: unknown;
    reported: Record<string, unknown>;
  };
  assert.equal(stale.desired, null);
  assert.equal(stale.reported.state, "off");
});

test("a refused brew delta still clears desired.brew when the snapshot changes", async () => {
  const harness = createHarness({
    ...machineConfiguration,
    initialWaterMl: 0,
  });
  harness.shadow.attach(CONNECTION);
  await flush();

  harness.port.deltaStream?.emit({ state: { brew: true } });
  await flush();

  assert.equal(harness.service.snapshot().state, "ready");
  assert.equal(harness.service.snapshot().espressosBrewed, 0);
  assert.ok(
    harness.errors.some((text) => text.includes("brew refused")),
    `expected a refusal warning, got: ${JSON.stringify(harness.errors)}`,
  );
  assert.equal(harness.port.updates.length, 2);
  const update = lastUpdate(harness.port) as {
    desired: Record<string, unknown>;
    reported: Record<string, unknown>;
  };
  assert.deepEqual(update.desired, { brew: null });
  assert.equal(update.reported.state, "ready");
  assert.equal(update.reported.espressosBrewed, 0);

  await flush();
  assert.equal(harness.port.updates.length, 2);
});

test("a refused brew delta clears desired.brew when the snapshot is unchanged", async () => {
  const harness = createHarness({
    ...machineConfiguration,
    initialWaterMl: 30,
    initialCoffeeG: 8,
  });
  harness.shadow.attach(CONNECTION);
  await flush();

  harness.port.deltaStream?.emit({ state: { brew: true } });
  await flush();
  assert.equal(harness.service.snapshot().espressosBrewed, 1);
  assert.equal(harness.service.snapshot().waterMl, 0);
  const afterSuccess = harness.port.updates.length;

  harness.port.deltaStream?.emit({ state: { brew: true } });
  await flush();

  assert.equal(harness.service.snapshot().espressosBrewed, 1);
  assert.equal(harness.service.snapshot().waterMl, 0);
  assert.ok(
    harness.errors.some((text) => text.includes("brew refused")),
    `expected a refusal warning, got: ${JSON.stringify(harness.errors)}`,
  );
  assert.equal(harness.port.updates.length, afterSuccess + 1);
  assert.deepEqual(lastUpdate(harness.port), { desired: { brew: null } });

  await flush();
  assert.equal(harness.port.updates.length, afterSuccess + 1);
});

test("startup resync clears a pending brew the domain refuses", async () => {
  const harness = createHarness({
    ...machineConfiguration,
    initialWaterMl: 0,
  });
  harness.port.getShadowResult = {
    state: { delta: { brew: true } },
  };
  harness.shadow.attach(CONNECTION);
  await flush();

  assert.equal(harness.service.snapshot().state, "ready");
  assert.equal(harness.service.snapshot().espressosBrewed, 0);
  assert.ok(
    harness.errors.some((text) => text.includes("brew refused")),
  );
  assert.equal(harness.port.updates.length, 1);
  const update = lastUpdate(harness.port) as {
    desired: Record<string, unknown>;
    reported: Record<string, unknown>;
  };
  assert.deepEqual(update.desired, { brew: null });
  assert.equal(update.reported.state, "ready");
});

test("local commands publish reported state and skip unchanged snapshots", async () => {
  const harness = createHarness();
  harness.shadow.attach(CONNECTION);
  await flush();

  harness.service.powerOn();
  await flush();
  let reported = reportedOf(harness.port);
  assert.equal(reported.state, "heating");
  assert.equal(reported.temperatureC, 20);
  assert.equal("desired" in lastUpdate(harness.port), false);

  harness.service.refillWater({ amount: 10 });
  await flush();
  assert.equal(reportedOf(harness.port).waterMl, 760);

  harness.service.refillCoffee({ amount: 5 });
  await flush();
  assert.equal(reportedOf(harness.port).coffeeG, 205);

  harness.service.brew();
  await flush();
  reported = reportedOf(harness.port);
  assert.equal(reported.state, "ready");
  assert.equal(reported.espressosBrewed, 1);
  assert.equal(reported.waterMl, 730);
  assert.equal(reported.coffeeG, 197);
  assert.equal("desired" in lastUpdate(harness.port), false);

  harness.service.powerOff();
  await flush();
  assert.equal(reportedOf(harness.port).state, "off");
  assert.equal(reportedOf(harness.port).temperatureC, 20);

  const updates = harness.port.updates.length;
  harness.service.powerOff();
  harness.service.status();
  harness.service.advance(1000);
  await flush();
  assert.equal(harness.port.updates.length, updates);

  harness.service.powerOn();
  await flush();
  harness.service.advance(1000);
  await flush();
  reported = reportedOf(harness.port);
  assert.equal(reported.state, "heating");
  assert.equal(reported.temperatureC, 30);
});

test("a refused local brew reports the state reached and skips an unchanged one", async () => {
  const changed = createHarness({
    ...machineConfiguration,
    initialWaterMl: 0,
  });
  changed.shadow.attach(CONNECTION);
  await flush();

  assert.throws(
    () => changed.service.brew(),
    (error: unknown) => error instanceof DomainError,
  );
  await flush();

  assert.equal(changed.service.snapshot().state, "ready");
  assert.equal(changed.service.snapshot().espressosBrewed, 0);
  const reported = reportedOf(changed.port);
  assert.equal(reported.state, "ready");
  assert.equal(reported.espressosBrewed, 0);
  assert.equal("desired" in lastUpdate(changed.port), false);

  const unchanged = createHarness({
    ...machineConfiguration,
    initialWaterMl: 30,
    initialCoffeeG: 8,
  });
  unchanged.shadow.attach(CONNECTION);
  await flush();
  unchanged.service.brew();
  await flush();
  const updates = unchanged.port.updates.length;

  assert.throws(() => unchanged.service.brew());
  await flush();
  assert.equal(unchanged.service.snapshot().waterMl, 0);
  assert.equal(unchanged.port.updates.length, updates);
});

test("local commands before attach are reported by the startup resync", async () => {
  const harness = createHarness();
  harness.service.powerOn();
  assert.equal(harness.port.updates.length, 0);

  harness.shadow.attach(CONNECTION);
  await flush();

  assert.equal(reportedOf(harness.port).state, "heating");
  assert.equal(harness.port.updates.length, 1);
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

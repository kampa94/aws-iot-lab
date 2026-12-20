import assert from "node:assert/strict";
import { test } from "node:test";

import { CoffeeMachine } from "../src/domain/coffee-machine";
import type { MachineConfiguration } from "../src/domain/coffee-machine";
import { DomainError } from "../src/domain/errors";
import type { DomainErrorCode } from "../src/domain/errors";
import { machineConfiguration } from "./support/helpers";

function readyMachine(configuration?: MachineConfiguration): CoffeeMachine {
  const machine = new CoffeeMachine(configuration ?? machineConfiguration());
  machine.powerOn();
  machine.advance(7300);
  assert.equal(machine.snapshot().state, "ready");
  return machine;
}

function errorWithCode(code: DomainErrorCode) {
  return (error: unknown): boolean => {
    assert.ok(error instanceof DomainError);
    assert.equal(error.code, code);
    assert.ok(error.message.length > 0);
    return true;
  };
}

test("initial snapshot is complete, immutable, and hides internal references", () => {
  const machine = new CoffeeMachine(machineConfiguration());
  const snapshot = machine.snapshot();

  assert.deepEqual(snapshot, {
    state: "off",
    waterMl: 100,
    coffeeG: 50,
    temperatureC: 20,
    espressosBrewed: 0,
    remainingBrewTimeMs: 0,
    boilerOnMs: 0,
    waterPumpedMlTotal: 0,
    brewsSinceDescale: 0,
  });
  assert.ok(Object.isFrozen(snapshot));
  assert.throws(() => {
    (snapshot as { state: string }).state = "ready";
  }, TypeError);
  assert.equal(machine.snapshot().state, "off");
});

test("heating advances through partial ticks and never exceeds the target", () => {
  const machine = new CoffeeMachine(machineConfiguration());

  machine.powerOn();
  assert.equal(machine.snapshot().state, "heating");
  machine.advance(3000);
  assert.equal(machine.snapshot().temperatureC, 50);
  assert.equal(machine.snapshot().state, "heating");

  machine.powerOn();
  assert.equal(machine.snapshot().temperatureC, 50);
  machine.advance(4000);
  assert.equal(machine.snapshot().temperatureC, 90);
  assert.equal(machine.snapshot().state, "heating");

  machine.advance(10_000);
  assert.equal(machine.snapshot().temperatureC, 93);
  assert.equal(machine.snapshot().state, "ready");
});

test("zero tick is a no-op and invalid ticks do not mutate state", () => {
  const machine = new CoffeeMachine(machineConfiguration());
  machine.powerOn();
  machine.advance(0);
  const before = machine.snapshot();

  for (const value of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => machine.advance(value), errorWithCode("INVALID_TICK"));
  }
  assert.deepEqual(machine.snapshot(), before);
});

test("brew rejects a powered-off machine and incomplete heating", () => {
  const machine = new CoffeeMachine(machineConfiguration());
  assert.throws(() => machine.brew(), errorWithCode("MACHINE_NOT_READY"));

  machine.powerOn();
  machine.advance(1000);
  assert.throws(() => machine.brew(), errorWithCode("MACHINE_NOT_READY"));
  assert.equal(machine.snapshot().waterMl, 100);
  assert.equal(machine.snapshot().coffeeG, 50);
});

test("brew consumes once and completes only after the full duration", () => {
  const machine = readyMachine();

  machine.brew();
  assert.deepEqual(machine.snapshot(), {
    state: "brewing",
    waterMl: 70,
    coffeeG: 42,
    temperatureC: 93,
    espressosBrewed: 0,
    remainingBrewTimeMs: 3000,
    boilerOnMs: 7300,
    waterPumpedMlTotal: 0,
    brewsSinceDescale: 0,
  });

  machine.advance(1000);
  assert.equal(machine.snapshot().remainingBrewTimeMs, 2000);
  assert.equal(machine.snapshot().espressosBrewed, 0);
  machine.advance(1999);
  assert.equal(machine.snapshot().state, "brewing");
  assert.equal(machine.snapshot().remainingBrewTimeMs, 1);
  machine.advance(1);

  assert.equal(machine.snapshot().state, "ready");
  assert.equal(machine.snapshot().espressosBrewed, 1);
  assert.equal(machine.snapshot().waterMl, 70);
  assert.equal(machine.snapshot().coffeeG, 42);
  assert.equal(machine.snapshot().boilerOnMs, 10300);
  assert.equal(machine.snapshot().waterPumpedMlTotal, 30);
  assert.equal(machine.snapshot().brewsSinceDescale, 1);
  machine.advance(5000);
  assert.equal(machine.snapshot().espressosBrewed, 1);
  assert.equal(machine.snapshot().waterMl, 70);
  // The boiler stays on while ready: idle time is service time too.
  assert.equal(machine.snapshot().boilerOnMs, 15300);
});

test("a second brew is rejected without a second consumption", () => {
  const machine = readyMachine();
  machine.brew();
  const before = machine.snapshot();

  assert.throws(() => machine.brew(), errorWithCode("BREW_IN_PROGRESS"));
  machine.powerOn();
  assert.deepEqual(machine.snapshot(), before);
});

test("a tick beyond the duration completes only one brew", () => {
  const machine = readyMachine();
  machine.brew();
  machine.advance(9000);

  assert.equal(machine.snapshot().state, "ready");
  assert.equal(machine.snapshot().remainingBrewTimeMs, 0);
  assert.equal(machine.snapshot().espressosBrewed, 1);
});

test("power-off and refills are blocked while brewing", () => {
  const machine = readyMachine();
  machine.brew();
  const before = machine.snapshot();

  assert.throws(() => machine.powerOff(), errorWithCode("BREW_IN_PROGRESS"));
  assert.throws(
    () => machine.refillWater(10),
    errorWithCode("BREW_IN_PROGRESS"),
  );
  assert.throws(
    () => machine.refillCoffee(10),
    errorWithCode("BREW_IN_PROGRESS"),
  );
  assert.deepEqual(machine.snapshot(), before);

  machine.advance(3000);
  machine.powerOff();
  assert.equal(machine.snapshot().state, "off");
  assert.equal(machine.snapshot().temperatureC, 20);
  machine.powerOff();
  assert.equal(machine.snapshot().state, "off");
});

test("factory reset wipes consumables, aborts brewing, and preserves lifetime data", () => {
  const machine = readyMachine();
  machine.brew();
  machine.advance(3000);
  machine.brew();
  assert.equal(machine.snapshot().state, "brewing");
  assert.equal(machine.snapshot().espressosBrewed, 1);

  machine.factoryReset();

  assert.deepEqual(machine.snapshot(), {
    state: "off",
    waterMl: 0,
    coffeeG: 0,
    temperatureC: 20,
    espressosBrewed: 1,
    remainingBrewTimeMs: 0,
    boilerOnMs: 10300,
    waterPumpedMlTotal: 30,
    brewsSinceDescale: 1,
  });
  machine.advance(10_000);
  assert.equal(machine.snapshot().espressosBrewed, 1);
  assert.equal(machine.snapshot().state, "off");
  assert.equal(machine.snapshot().boilerOnMs, 10300);
});

test("power-off during heating is idempotent and requires a new cycle", () => {
  const machine = new CoffeeMachine(machineConfiguration());
  machine.powerOn();
  machine.advance(3000);
  machine.powerOff();
  machine.powerOn();

  assert.equal(machine.snapshot().state, "heating");
  assert.equal(machine.snapshot().temperatureC, 20);
  machine.advance(7300);
  assert.equal(machine.snapshot().state, "ready");
});

test("water refill accepts finite positive values up to exact capacity", () => {
  const machine = new CoffeeMachine(machineConfiguration());
  machine.refillWater(100.5);
  assert.equal(machine.snapshot().waterMl, 200.5);
  machine.refillWater(799.5);
  assert.equal(machine.snapshot().waterMl, 1000);

  assert.throws(
    () => machine.refillWater(0.01),
    errorWithCode("WATER_CAPACITY_EXCEEDED"),
  );
  assert.equal(machine.snapshot().waterMl, 1000);
});

test("coffee refill rejects overflow without mutating the resource", () => {
  const machine = new CoffeeMachine(machineConfiguration());
  machine.refillCoffee(25.5);
  assert.equal(machine.snapshot().coffeeG, 75.5);

  assert.throws(
    () => machine.refillCoffee(174.51),
    errorWithCode("COFFEE_CAPACITY_EXCEEDED"),
  );
  assert.equal(machine.snapshot().coffeeG, 75.5);
  machine.refillCoffee(174.5);
  assert.equal(machine.snapshot().coffeeG, 250);
});

test("invalid refills leave both resources unchanged", () => {
  const machine = new CoffeeMachine(machineConfiguration());
  const before = machine.snapshot();

  for (const value of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => machine.refillWater(value),
      errorWithCode("INVALID_AMOUNT"),
    );
    assert.throws(
      () => machine.refillCoffee(value),
      errorWithCode("INVALID_AMOUNT"),
    );
  }
  assert.deepEqual(machine.snapshot(), before);
});

test("water exhaustion blocks the next cycle without negative values", () => {
  const configuration = machineConfiguration({
    initialWaterMl: 30,
    initialCoffeeG: 16,
  });
  const machine = readyMachine(configuration);
  machine.brew();
  machine.advance(3000);
  const before = machine.snapshot();

  assert.throws(() => machine.brew(), errorWithCode("INSUFFICIENT_WATER"));
  assert.deepEqual(machine.snapshot(), before);
  assert.equal(machine.snapshot().waterMl, 0);
  assert.equal(machine.snapshot().espressosBrewed, 1);
});

test("coffee exhaustion blocks the next cycle without consuming water", () => {
  const configuration = machineConfiguration({
    initialWaterMl: 100,
    initialCoffeeG: 8,
  });
  const machine = readyMachine(configuration);
  machine.brew();
  machine.advance(3000);
  const before = machine.snapshot();

  assert.throws(() => machine.brew(), errorWithCode("INSUFFICIENT_COFFEE"));
  assert.deepEqual(machine.snapshot(), before);
  assert.equal(machine.snapshot().waterMl, 70);
  assert.equal(machine.snapshot().coffeeG, 0);
});

test("resource checks are atomic when both resources are insufficient", () => {
  const machine = readyMachine(
    machineConfiguration({ initialWaterMl: 0, initialCoffeeG: 0 }),
  );

  assert.throws(() => machine.brew(), errorWithCode("INSUFFICIENT_WATER"));
  assert.equal(machine.snapshot().state, "ready");
  assert.equal(machine.snapshot().waterMl, 0);
  assert.equal(machine.snapshot().coffeeG, 0);
  assert.equal(machine.snapshot().espressosBrewed, 0);
});

test("constructor rejects inconsistent configurations", () => {
  assert.throws(
    () => new CoffeeMachine(machineConfiguration({ initialWaterMl: 1001 })),
    errorWithCode("INVALID_CONFIGURATION"),
  );
  assert.throws(
    () => new CoffeeMachine(machineConfiguration({ targetTemperatureC: 20 })),
    errorWithCode("INVALID_CONFIGURATION"),
  );
});

test("constructor rejects invalid maintenance thresholds", () => {
  assert.throws(
    () =>
      new CoffeeMachine(
        machineConfiguration({
          maintenance: { descaleBrews: 0, boilerServiceHours: 1000 },
        }),
      ),
    errorWithCode("INVALID_CONFIGURATION"),
  );
  assert.throws(
    () =>
      new CoffeeMachine(
        machineConfiguration({
          maintenance: { descaleBrews: 200, boilerServiceHours: -1 },
        }),
      ),
    errorWithCode("INVALID_CONFIGURATION"),
  );
});

test("descale restarts its counter without touching lifetime data", () => {
  const machine = readyMachine(
    machineConfiguration({
      maintenance: { descaleBrews: 2, boilerServiceHours: 1000 },
    }),
  );
  machine.brew();
  machine.advance(3000);
  machine.descale();
  assert.equal(machine.snapshot().brewsSinceDescale, 0);
  assert.equal(machine.snapshot().espressosBrewed, 1);
  assert.equal(machine.snapshot().waterPumpedMlTotal, 30);
  assert.equal(machine.snapshot().boilerOnMs, 10300);
});

test("maintenance warnings turn on at their thresholds", () => {
  const configuration = machineConfiguration({
    maintenance: { descaleBrews: 1, boilerServiceHours: 1 / 3600 },
  });
  const machine = readyMachine(configuration);
  assert.deepEqual(machine.maintenanceWarnings(), ["boiler_service_due"]);

  machine.brew();
  machine.advance(3000);
  assert.deepEqual(machine.maintenanceWarnings(), [
    "descale_due",
    "boiler_service_due",
  ]);

  machine.descale();
  assert.deepEqual(machine.maintenanceWarnings(), ["boiler_service_due"]);
});

test("restore accepts snapshots written before maintenance counters", () => {
  const machine = new CoffeeMachine(machineConfiguration());
  // A snapshot persisted by an older build: no maintenance fields at all.
  machine.restore({
    state: "ready",
    waterMl: 750,
    coffeeG: 200,
    temperatureC: 93,
    espressosBrewed: 3,
    remainingBrewTimeMs: 0,
  });
  assert.equal(machine.snapshot().boilerOnMs, 0);
  assert.equal(machine.snapshot().waterPumpedMlTotal, 0);
  assert.equal(machine.snapshot().brewsSinceDescale, 0);
});

test("restore persists maintenance counters from newer snapshots", () => {
  const machine = new CoffeeMachine(machineConfiguration());
  machine.restore({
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
  assert.equal(machine.snapshot().boilerOnMs, 5000);
  assert.equal(machine.snapshot().waterPumpedMlTotal, 90);
  assert.equal(machine.snapshot().brewsSinceDescale, 3);
});

test("restore rejects corrupt maintenance counters", () => {
  const machine = new CoffeeMachine(machineConfiguration());
  assert.throws(
    () =>
      machine.restore({
        state: "ready",
        waterMl: 750,
        coffeeG: 200,
        temperatureC: 93,
        espressosBrewed: 3,
        remainingBrewTimeMs: 0,
        boilerOnMs: -1,
      }),
    errorWithCode("INVALID_SNAPSHOT"),
  );
  assert.throws(
    () =>
      machine.restore({
        state: "ready",
        waterMl: 750,
        coffeeG: 200,
        temperatureC: 93,
        espressosBrewed: 3,
        remainingBrewTimeMs: 0,
        brewsSinceDescale: 1.5,
      }),
    errorWithCode("INVALID_SNAPSHOT"),
  );
});

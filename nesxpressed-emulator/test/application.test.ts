import assert from "node:assert/strict";
import { test } from "node:test";

import { CoffeeService } from "../src/application/coffee-service";
import { CoffeeMachine } from "../src/domain/coffee-machine";
import type { MachineConfiguration } from "../src/domain/coffee-machine";
import { DomainError } from "../src/domain/errors";
import { ConsoleTelemetryPublisher } from "../src/telemetry/console-publisher";
import type {
  Telemetry,
  TelemetryPublisher,
} from "../src/telemetry/telemetry";
import { FixedClock, machineConfiguration } from "./support/helpers";

class MockPublisher implements TelemetryPublisher {
  public readonly publications: Readonly<Telemetry>[] = [];

  public publish(telemetry: Readonly<Telemetry>): void {
    this.publications.push(telemetry);
  }
}

function createService(
  configuration: MachineConfiguration = machineConfiguration(),
) {
  const publisher = new MockPublisher();
  const machine = new CoffeeMachine(configuration);
  const service = new CoffeeService(machine, publisher, new FixedClock());
  return { service, publisher, machine };
}

test("status publishes a complete DTO with injected clock", () => {
  const { service, publisher } = createService();
  service.status();

  assert.equal(publisher.publications.length, 1);
  assert.deepEqual(publisher.publications[0], {
    timestamp: "2027-01-01T00:00:00.000Z",
    event: "status",
    state: "off",
    waterMl: 100,
    coffeeG: 50,
    temperatureC: 20,
    espressosBrewed: 0,
  });
  assert.ok(Object.isFrozen(publisher.publications[0]));
});

test("power-on and power-off publish the states actually reached", () => {
  const { service, publisher } = createService();
  service.powerOn();
  service.powerOff();

  assert.deepEqual(
    publisher.publications.map((item) => [item.event, item.state]),
    [
      ["power_on", "heating"],
      ["power_off", "off"],
    ],
  );
});

test("factory reset publishes its snapshot and preserves completed brews", () => {
  const { service, publisher, machine } = createService();
  service.brew();
  machine.brew();

  service.factoryReset();

  const result = publisher.publications.at(-1);
  assert.equal(result?.event, "factory_reset");
  assert.equal(result?.state, "off");
  assert.equal(result?.waterMl, 0);
  assert.equal(result?.coffeeG, 0);
  assert.equal(result?.temperatureC, 20);
  assert.equal(result?.espressosBrewed, 1);
  assert.equal(service.snapshot().remainingBrewTimeMs, 0);
});

test("brew from off completes heating and brewing deterministically", () => {
  const { service, publisher } = createService();
  service.brew();

  assert.equal(publisher.publications.length, 1);
  const result = publisher.publications[0];
  assert.ok(result !== undefined);
  assert.equal(result.event, "brew_completed");
  assert.equal(result.state, "ready");
  assert.equal(result.temperatureC, 93);
  assert.equal(result.waterMl, 70);
  assert.equal(result.coffeeG, 42);
  assert.equal(result.espressosBrewed, 1);
});

test("brew from ready skips heating and increments the counter", () => {
  const { service, publisher } = createService();
  service.powerOn();
  service.advance(7300);
  service.brew();
  service.brew();

  const results = publisher.publications.filter(
    (item) => item.event === "brew_completed",
  );
  assert.equal(results.length, 2);
  assert.equal(results[1]?.espressosBrewed, 2);
  assert.equal(results[1]?.waterMl, 40);
  assert.equal(results[1]?.coffeeG, 34);
});

test("a resource error does not publish a false success", () => {
  const configuration = machineConfiguration({
    initialWaterMl: 30,
    initialCoffeeG: 8,
  });
  const { service, publisher } = createService(configuration);
  service.brew();

  assert.throws(
    () => service.brew(),
    (error: unknown) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.code, "INSUFFICIENT_WATER");
      return true;
    },
  );
  assert.equal(publisher.publications.length, 1);
  assert.equal(publisher.publications[0]?.espressosBrewed, 1);
});

test("refills use the same handlers and return updated snapshots", () => {
  const { service, publisher } = createService();
  service.refillWater({ amount: 12.5 });
  service.refillCoffee({ amount: 7.5 });

  assert.equal(publisher.publications[0]?.event, "water_refilled");
  assert.equal(publisher.publications[0]?.waterMl, 112.5);
  assert.equal(publisher.publications[1]?.event, "coffee_refilled");
  assert.equal(publisher.publications[1]?.coffeeG, 57.5);
});

test("application timer advances the domain and publishes periodic telemetry", () => {
  const { service, publisher } = createService();
  service.powerOn();
  service.advance(3000);
  service.publishPeriodicTelemetry();

  const periodic = publisher.publications[1];
  assert.equal(periodic?.event, "periodic");
  assert.equal(periodic?.state, "heating");
  assert.equal(periodic?.temperatureC, 50);
});

test("service and machine share only the machine immutable configuration", () => {
  const configuration = machineConfiguration();
  const { service, publisher, machine } = createService(configuration);

  Reflect.set(configuration, "heatingRateCPerSecond", 1);
  Reflect.set(configuration.recipe, "waterMl", 10);
  service.brew();

  assert.ok(Object.isFrozen(machine.configuration));
  assert.ok(Object.isFrozen(machine.configuration.recipe));
  assert.equal(machine.configuration.heatingRateCPerSecond, 10);
  assert.equal(machine.configuration.recipe.waterMl, 30);
  assert.equal(publisher.publications[0]?.temperatureC, 93);
  assert.equal(publisher.publications[0]?.waterMl, 70);
});

test("state listeners observe local mutations, ticks, and refused brews", () => {
  const { service } = createService();
  let calls = 0;
  service.addStateListener(() => {
    calls += 1;
  });

  service.status();
  service.publishPeriodicTelemetry();
  assert.equal(calls, 0);

  service.powerOn();
  service.powerOn();
  service.powerOff();
  service.refillWater({ amount: 1 });
  service.refillCoffee({ amount: 1 });
  service.advance(1000);
  assert.equal(calls, 6);

  service.brew();
  assert.equal(calls, 7);
  assert.equal(service.snapshot().espressosBrewed, 1);

  const empty = createService(machineConfiguration({ initialWaterMl: 0 }));
  let refused = 0;
  empty.service.addStateListener(() => {
    refused += 1;
  });
  assert.throws(
    () => empty.service.brew(),
    (error: unknown) => error instanceof DomainError,
  );
  assert.equal(refused, 1);
  assert.equal(empty.service.snapshot().state, "ready");
  assert.equal(empty.service.snapshot().espressosBrewed, 0);
  assert.equal(empty.publisher.publications.length, 0);
});

test("console adapter serializes exactly one JSON document per line", () => {
  let output = "";
  const publisher = new ConsoleTelemetryPublisher((text) => {
    output += text;
  });
  const telemetry = {
    timestamp: "2027-01-01T00:00:00.000Z",
    event: "status",
    state: "off",
    waterMl: 1,
    coffeeG: 2,
    temperatureC: 20,
    espressosBrewed: 0,
  } as const;

  publisher.publish(telemetry);

  assert.ok(output.endsWith("\n"));
  assert.deepEqual(JSON.parse(output), telemetry);
});

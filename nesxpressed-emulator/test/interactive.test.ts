import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { test } from "node:test";

import type { CliHandler } from "../src/application/coffee-service";
import { CoffeeService } from "../src/application/coffee-service";
import {
  runInteractiveLine,
  startInteractive,
} from "../src/cli/interactive";
import type { IntervalScheduler } from "../src/cli/interactive";
import { createProgram } from "../src/cli/program";
import { MAX_TIMER_INTERVAL_MS } from "../src/config/configuration";
import { CoffeeMachine } from "../src/domain/coffee-machine";
import { DomainError } from "../src/domain/errors";
import type {
  Telemetry,
  TelemetryPublisher,
} from "../src/telemetry/telemetry";
import { FixedClock, machineConfiguration } from "./support/helpers";

function createHarness() {
  const calls: string[] = [];
  const stdout: string[] = [];
  const stderr: string[] = [];
  const handler: CliHandler = {
    status: () => {
      calls.push("status");
    },
    powerOn: () => {
      calls.push("power-on");
    },
    powerOff: () => {
      calls.push("power-off");
    },
    brew: ({ beverage }) => {
      calls.push(`brew:${beverage}`);
    },
    descale: () => {
      calls.push("descale");
    },
    refillWater: ({ amount }) => {
      calls.push(`water:${amount}`);
    },
    refillCoffee: ({ amount }) => {
      calls.push(`coffee:${amount}`);
    },
  };
  const factory = () =>
    createProgram(handler, {
      writeOut: (text) => {
        stdout.push(text);
      },
      writeErr: (text) => {
        stderr.push(text);
      },
    });
  const writeErr = (text: string): void => {
    stderr.push(text);
  };
  return { calls, stdout, stderr, factory, writeErr, handler };
}

test("interactive routing reuses CLI factory and options", async () => {
  const harness = createHarness();

  assert.equal(
    await runInteractiveLine("power-on", harness.factory, harness.writeErr),
    "continue",
  );
  assert.equal(
    await runInteractiveLine(
      "brew --beverage espresso",
      harness.factory,
      harness.writeErr,
    ),
    "continue",
  );
  assert.equal(
    await runInteractiveLine(
      "refill-coffee --amount 2.5",
      harness.factory,
      harness.writeErr,
    ),
    "continue",
  );
  assert.deepEqual(harness.calls, [
    "power-on",
    "brew:espresso",
    "coffee:2.5",
  ]);
  assert.deepEqual(harness.stderr, []);
});

test("help shows Commander help without closing the REPL", async () => {
  const harness = createHarness();

  const result = await runInteractiveLine(
    "help",
    harness.factory,
    harness.writeErr,
  );

  assert.equal(result, "continue");
  assert.match(harness.stdout.join(""), /Usage: nesxpressed/);
  assert.deepEqual(harness.stderr, []);
});

test("a parsing error does not close the REPL and the next command works", async () => {
  const harness = createHarness();

  const errorResult = await runInteractiveLine(
    "refill-water --amount zero",
    harness.factory,
    harness.writeErr,
  );
  const nextResult = await runInteractiveLine(
    "status",
    harness.factory,
    harness.writeErr,
  );

  assert.equal(errorResult, "continue");
  assert.equal(nextResult, "continue");
  assert.match(harness.stderr.join(""), /invalid amount/);
  assert.deepEqual(harness.calls, ["status"]);
});

test("a domain error does not close the REPL or produce a stack", async () => {
  const harness = createHarness();
  harness.handler.status = () => {
    throw new DomainError("MACHINE_NOT_READY", "Not ready.");
  };

  const result = await runInteractiveLine(
    "status",
    harness.factory,
    harness.writeErr,
  );

  assert.equal(result, "continue");
  assert.match(harness.stderr.join(""), /\[MACHINE_NOT_READY\] Not ready/);
  assert.doesNotMatch(harness.stderr.join(""), /\n\s+at /);
});

test("exit ends routing and blank lines are ignored", async () => {
  const harness = createHarness();
  let factoryCalls = 0;
  const factory = () => {
    factoryCalls += 1;
    return harness.factory();
  };

  assert.equal(
    await runInteractiveLine("   ", factory, harness.writeErr),
    "continue",
  );
  assert.equal(
    await runInteractiveLine("exit", factory, harness.writeErr),
    "exit",
  );
  assert.equal(factoryCalls, 0);
  assert.deepEqual(harness.calls, []);
});

class RecordingPublisher implements TelemetryPublisher {
  public readonly publications: Readonly<Telemetry>[] = [];

  public publish(telemetry: Readonly<Telemetry>): void {
    this.publications.push(telemetry);
  }
}

class FakeScheduler implements IntervalScheduler {
  public intervalMs: number | undefined;
  public setCount = 0;
  public clearCount = 0;
  private callback: (() => void) | undefined;
  private handle: object | undefined;

  public setInterval(callback: () => void, intervalMs: number): unknown {
    this.setCount += 1;
    this.callback = callback;
    this.intervalMs = intervalMs;
    this.handle = {};
    return this.handle;
  }

  public clearInterval(handle: unknown): void {
    assert.equal(handle, this.handle);
    this.clearCount += 1;
    this.callback = undefined;
    this.handle = undefined;
  }

  public fire(): void {
    this.callback?.();
  }
}

function createScheduledHarness() {
  const input = new PassThrough();
  const output = new PassThrough();
  const publisher = new RecordingPublisher();
  const machine = new CoffeeMachine(machineConfiguration());
  const service = new CoffeeService(machine, publisher, new FixedClock());
  const scheduler = new FakeScheduler();
  let stderr = "";
  const start = (tickMs = 12_000, telemetryIntervalMs = 5000) =>
    startInteractive({
      createProgram: () => {
        throw new Error("Program factory must not be called by timer tests.");
      },
      service,
      tickMs,
      telemetryIntervalMs,
      input,
      output,
      writeOut: () => {},
      writeErr: (text) => {
        stderr += text;
      },
      scheduler,
    });
  return {
    input,
    output,
    publisher,
    machine,
    service,
    scheduler,
    start,
    stderr: () => stderr,
  };
}

test("periodic timer publishes every matured interval and preserves the remainder", async () => {
  const harness = createScheduledHarness();
  harness.service.powerOn();
  const running = harness.start();

  assert.equal(harness.scheduler.setCount, 1);
  assert.equal(harness.scheduler.intervalMs, 12_000);

  harness.scheduler.fire();
  const periodics = () =>
    harness.publisher.publications.filter((item) => item.event === "periodic");
  assert.equal(periodics().length, 2);
  assert.equal(harness.machine.snapshot().temperatureC, 93);

  harness.scheduler.fire();
  assert.equal(periodics().length, 4);
  harness.scheduler.fire();
  assert.equal(periodics().length, 7);
  assert.ok(periodics().every((item) => item.state === "ready"));

  harness.input.end();
  await running;
  assert.equal(harness.scheduler.clearCount, 1);
  assert.equal(harness.stderr(), "");
});

test("SIGINT releases the injected scheduler without real timers", async () => {
  const harness = createScheduledHarness();
  Object.defineProperty(harness.input, "isTTY", { value: true });
  const running = harness.start();

  harness.input.write("\x03");
  await running;

  assert.equal(harness.scheduler.setCount, 1);
  assert.equal(harness.scheduler.clearCount, 1);
  harness.scheduler.fire();
  assert.equal(harness.publisher.publications.length, 0);
  assert.equal(harness.stderr(), "");
});

test("interactive scheduling rejects fractional and overflowing intervals", async () => {
  for (const field of ["tickMs", "telemetryIntervalMs"] as const) {
    for (const value of [0, 1.5, MAX_TIMER_INTERVAL_MS + 1]) {
      const harness = createScheduledHarness();
      const running =
        field === "tickMs"
          ? harness.start(value, 5000)
          : harness.start(1000, value);

      await assert.rejects(
        running,
        new RegExp(
          `${field} must be an integer between 1 and ${MAX_TIMER_INTERVAL_MS} ms`,
        ),
      );
      assert.equal(harness.scheduler.setCount, 0);
    }
  }
});

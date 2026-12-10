import type { Readable, Writable } from "node:stream";
import { createInterface } from "node:readline";

import type { Command } from "commander";

import type { CoffeeService } from "../application/coffee-service";
import { MAX_TIMER_INTERVAL_MS } from "../config/configuration";
import { runProgram } from "./execution";

export type InteractiveLineResult = "continue" | "exit";
export type ProgramFactory = () => Command;

/** Pure REPL routing, separated from readline and timers for tests without waits. */
export async function runInteractiveLine(
  line: string,
  createProgram: ProgramFactory,
  writeErr: (text: string) => void,
): Promise<InteractiveLineResult> {
  const text = line.trim();
  if (text.length === 0) {
    return "continue";
  }
  if (text === "exit") {
    return "exit";
  }

  const args = text === "help" ? ["--help"] : text.split(/\s+/);
  await runProgram(createProgram(), args, writeErr);
  return "continue";
}

/** Injectable interval scheduler for deterministic REPL tests. */
export interface IntervalScheduler {
  setInterval(callback: () => void, intervalMs: number): unknown;
  clearInterval(handle: unknown): void;
}

const systemScheduler: IntervalScheduler = {
  setInterval: (callback, intervalMs) => setInterval(callback, intervalMs),
  clearInterval: (handle) => {
    clearInterval(handle as NodeJS.Timeout);
  },
};

export interface InteractiveOptions {
  readonly createProgram: ProgramFactory;
  readonly service: CoffeeService;
  readonly tickMs: number;
  readonly telemetryIntervalMs: number;
  readonly input?: Readable;
  readonly output?: Writable;
  readonly writeOut?: (text: string) => void;
  readonly writeErr?: (text: string) => void;
  readonly scheduler?: IntervalScheduler;
}

function validateTimerInterval(value: number, name: string): void {
  if (
    !Number.isInteger(value) ||
    value < 1 ||
    value > MAX_TIMER_INTERVAL_MS
  ) {
    throw new RangeError(
      `${name} must be an integer between 1 and ${MAX_TIMER_INTERVAL_MS} ms.`,
    );
  }
}

/** Starts readline and one timer; both are always released. */
export async function startInteractive(
  options: InteractiveOptions,
): Promise<void> {
  validateTimerInterval(options.tickMs, "tickMs");
  validateTimerInterval(options.telemetryIntervalMs, "telemetryIntervalMs");

  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const writeOut =
    options.writeOut ??
    ((text: string) => {
      output.write(text);
    });
  const writeErr =
    options.writeErr ??
    ((text: string) => {
      process.stderr.write(text);
    });
  const terminal = Boolean(
    (input as Readable & { readonly isTTY?: boolean }).isTTY,
  );
  const scheduler = options.scheduler ?? systemScheduler;

  const readline = createInterface({ input, output, terminal });
  await new Promise<void>((resolve) => {
    let active = true;
    let exitRequested = false;
    let processing = false;
    let telemetryElapsedMs = 0;
    let queue = Promise.resolve();
    let timerHandle: unknown;

    const cleanupTimer = (): void => {
      if (timerHandle !== undefined) {
        scheduler.clearInterval(timerHandle);
        timerHandle = undefined;
      }
    };

    const close = (): void => {
      if (exitRequested) {
        return;
      }
      exitRequested = true;
      active = false;
      cleanupTimer();
      readline.close();
    };

    timerHandle = scheduler.setInterval(() => {
      if (!active || processing) {
        return;
      }
      try {
        options.service.advance(options.tickMs);
        telemetryElapsedMs += options.tickMs;
        while (telemetryElapsedMs >= options.telemetryIntervalMs) {
          telemetryElapsedMs -= options.telemetryIntervalMs;
          options.service.publishPeriodicTelemetry();
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "unknown error";
        writeErr(`nesxpressed: ${message}\n`);
      }
    }, options.tickMs);

    const showPrompt = (): void => {
      if (active && terminal) {
        readline.prompt();
      }
    };

    readline.on("line", (line) => {
      queue = queue.then(async () => {
        if (exitRequested) {
          return;
        }
        processing = true;
        try {
          const result = await runInteractiveLine(
            line,
            options.createProgram,
            writeErr,
          );
          if (result === "exit") {
            close();
          }
        } catch (error) {
          const message =
            error instanceof Error ? error.message : "unknown error";
          writeErr(`nesxpressed: ${message}\n`);
        } finally {
          processing = false;
          showPrompt();
        }
      });
    });
    readline.on("SIGINT", close);
    readline.once("close", () => {
      active = false;
      cleanupTimer();
      // On EOF, complete lines already received; after `exit`, drain the queue.
      void queue.then(() => {
        resolve();
      });
    });

    writeOut(
      "Interactive mode. Commands: status, power-on, power-off, brew --beverage espresso, " +
        "refill-water --amount N, refill-coffee --amount N, provision --device-id <id>, help, exit.\n",
    );
    showPrompt();
  });
}

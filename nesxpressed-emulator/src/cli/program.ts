/**
 * Centralized nExpressed CLI configuration.
 *
 * Parsing is separated from execution: the factory receives application
 * handlers and contains no coffee-domain logic.
 */

import { Command, CommanderError, InvalidArgumentError } from "commander";

import type { CliHandler } from "../application/coffee-service";
import { defaultWriteErr, defaultWriteOut } from "../lib/io";
import { isFinitePositive } from "../lib/validation";

/** Version aligned with package.json (checked by a test). */
export const VERSION = "0.1.0";

/** Optional factory configuration, useful for tests. */
export interface ProgramConfiguration {
  version?: string;
  provision?: ProvisionHandler;
  writeOut?: (text: string) => void;
  writeErr?: (text: string) => void;
}

/** Validated options for the `provision` command. */
export interface ProvisionOptions {
  readonly deviceId: string;
}

/**
 * Infrastructure handler invoked by `provision`; composed lazily because the
 * SDK is only needed for the cloud exchange.
 */
export type ProvisionHandler = (options: ProvisionOptions) => void | Promise<void>;

/** Validates a finite, positive numeric amount. */
export function validateAmount(value: string | undefined): number {
  if (value === undefined) {
    throw new InvalidArgumentError(
      "required option missing: --amount <number>.",
    );
  }

  const amount = Number(value);
  if (!isFinitePositive(amount)) {
    throw new InvalidArgumentError(
      `invalid amount: "${value}". Enter a finite, positive number.`,
    );
  }

  return amount;
}

/** Validates the beverage: espresso is the only supported value. */
export function validateBeverage(value: string | undefined): "espresso" {
  if (value === undefined) {
    throw new InvalidArgumentError(
      "required option missing: --beverage <name>.",
    );
  }

  if (value !== "espresso") {
    throw new InvalidArgumentError(
      `invalid beverage: "${value}". Only supported beverage: espresso.`,
    );
  }

  return "espresso";
}

/**
 * Validates the device id. The same value is used as thing name and as a
 * directory name, so it only accepts AWS IoT thing name characters.
 */
export function validateDeviceId(value: string | undefined): string {
  if (value === undefined) {
    throw new InvalidArgumentError(
      "required option missing: --device-id <id>.",
    );
  }

  const deviceId = value.trim();
  if (!/^[a-zA-Z0-9:_-]+$/.test(deviceId)) {
    throw new InvalidArgumentError(
      `invalid device id: "${value}". Use letters, digits, ":", "_" or "-" only.`,
    );
  }

  return deviceId;
}

function requireHandler(handler: CliHandler | undefined): CliHandler {
  if (handler === undefined) {
    throw new Error("Cannot execute commands without runtime composition.");
  }
  return handler;
}

function requireProvisionHandler(
  handler: ProvisionHandler | undefined,
): ProvisionHandler {
  if (handler === undefined) {
    throw new Error("Cannot provision without runtime composition.");
  }
  return handler;
}

function buildProgram(
  handler: CliHandler | undefined,
  configuration: ProgramConfiguration,
): Command {
  const program = new Command();

  program
    .name("nesxpressed")
    .description("Deterministic local emulator of an nExpressed espresso machine.")
    .version(
      configuration.version ?? VERSION,
      "-V, --version",
      "show version",
    )
    .option("--config <path>", "path to the configuration file")
    .helpOption("-h, --help", "show help")
    .helpCommand("help [command]", "show help for a command")
    .exitOverride();

  program.configureOutput({
    writeOut: configuration.writeOut ?? defaultWriteOut,
    writeErr: configuration.writeErr ?? defaultWriteErr,
    // Errors are formatted only once by `runProgram`.
    outputError: () => {},
  });

  program
    .command("status")
    .description("show the actual machine state")
    .action(async () => {
      await requireHandler(handler).status();
    });

  program
    .command("power-on")
    .description("power on the machine and start heating")
    .action(async () => {
      await requireHandler(handler).powerOn();
    });

  program
    .command("power-off")
    .description("power off the machine")
    .action(async () => {
      await requireHandler(handler).powerOff();
    });

  program
    .command("brew")
    .description("complete an espresso brew without real waits")
    .option(
      "-b, --beverage <name>",
      "beverage to brew (required, espresso only)",
    )
    .action(async (options: { beverage?: string }) => {
      const beverage = validateBeverage(options.beverage);
      await requireHandler(handler).brew({ beverage });
    });

  program
    .command("refill-water")
    .description("refill the water tank")
    .option(
      "-q, --amount <number>",
      "water amount in ml (required, finite and positive)",
    )
    .action(async (options: { amount?: string }) => {
      const amount = validateAmount(options.amount);
      await requireHandler(handler).refillWater({ amount });
    });

  program
    .command("refill-coffee")
    .description("refill the coffee container")
    .option(
      "-q, --amount <number>",
      "coffee amount in g (required, finite and positive)",
    )
    .action(async (options: { amount?: string }) => {
      const amount = validateAmount(options.amount);
      await requireHandler(handler).refillCoffee({ amount });
    });

  program
    .command("descale")
    .description("mark descale maintenance as performed")
    .action(async () => {
      await requireHandler(handler).descale();
    });

  program
    .command("provision")
    .description(
      "register the thing via fleet provisioning with the claim certificate",
    )
    .option(
      "-d, --device-id <id>",
      "device id used as thing name (required)",
    )
    .action(async (options: { deviceId?: string }) => {
      const deviceId = validateDeviceId(options.deviceId);
      await requireProvisionHandler(configuration.provision)({ deviceId });
    });

  // Commander does not know unknown commands: intercept them for a stable
  // English message without depending on its default wording.
  program.on("command:*", (operands: string[]) => {
    const name = operands[0];
    const detail = name === undefined ? "unknown command." : `unknown command: "${name}".`;
    throw new CommanderError(
      1,
      "commander.unknownCommand",
      `${detail} Use --help to list commands.`,
    );
  });

  return program;
}

/** Pre-parsed global configuration option and the arguments left for commands. */
export interface ConfigurationOptionResult {
  readonly configurationPath: string | undefined;
  readonly configurationError: string | undefined;
  readonly remainingArgs: string[];
}

/**
 * Extracts the global `--config <path>` option before full Commander parsing,
 * so static help/version and interactive mode detection can inspect the rest.
 */
export function extractConfigurationOption(
  args: string[],
): ConfigurationOptionResult {
  let configurationPath: string | undefined;
  let configurationError: string | undefined;
  const remainingArgs: string[] = [];
  const missingArgument = "option '--config <path>' argument missing";

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === undefined) {
      continue;
    }
    if (argument === "--") {
      remainingArgs.push(...args.slice(index));
      break;
    }
    if (argument === "--config") {
      const value = args[index + 1];
      if (value === undefined || value.startsWith("-")) {
        configurationError ??= missingArgument;
      } else {
        configurationPath = value;
        index += 1;
      }
      continue;
    }
    if (argument.startsWith("--config=")) {
      const value = argument.slice("--config=".length);
      if (value.length === 0) {
        configurationError ??= missingArgument;
      } else {
        configurationPath = value;
      }
      continue;
    }
    remainingArgs.push(argument);
  }

  return { configurationPath, configurationError, remainingArgs };
}

/** Creates the runtime Commander program with injected handlers. */
export function createProgram(
  handler: CliHandler,
  configuration: ProgramConfiguration = {},
): Command {
  return buildProgram(handler, configuration);
}

/** Creates a metadata-only program for help and version before composition. */
export function createStaticProgram(
  configuration: ProgramConfiguration = {},
): Command {
  return buildProgram(undefined, configuration);
}

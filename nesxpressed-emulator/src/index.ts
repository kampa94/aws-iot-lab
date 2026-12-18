/** nExpressed process entry point and lifecycle. */

import type { Readable, Writable } from "node:stream";

import { startInteractive } from "./cli/interactive";
import { runProgram } from "./cli/execution";
import {
  createStaticProgram,
  extractConfigurationOption,
} from "./cli/program";
import type { CompositionDependencies } from "./composition";
import {
  composeApplication,
  resolveConfigurationPath,
} from "./composition";
import { errorMessage, formatNesxpressedError } from "./lib/errors";
import { defaultWriteErr, defaultWriteOut } from "./lib/io";

export interface StartupOptions extends CompositionDependencies {
  readonly configurationPath?: string;
  readonly input?: Readable;
  readonly output?: Writable;
}

/** True when the module is executed directly rather than imported. */
export function isExecutedAsMain(): boolean {
  return require.main === module;
}

function needsStaticParsing(args: string[]): boolean {
  if (args[0] === "help" || args.includes("--help") || args.includes("-h")) {
    return true;
  }
  return (
    args.length === 1 && (args[0] === "--version" || args[0] === "-V")
  );
}

/**
 * Composes the application and runs the requested mode.
 * It never calls `process.exit`: main only sets `exitCode`.
 */
export async function startCli(
  argv: string[] = process.argv,
  options: StartupOptions = {},
): Promise<number> {
  const writeOut = options.writeOut ?? defaultWriteOut;
  const writeErr = options.writeErr ?? defaultWriteErr;
  const rawArgs = argv.slice(2);
  const { configurationPath, configurationError, remainingArgs } =
    extractConfigurationOption(rawArgs);

  if (configurationError !== undefined) {
    writeErr(formatNesxpressedError(configurationError));
    return 1;
  }

  if (needsStaticParsing(remainingArgs)) {
    return await runProgram(
      createStaticProgram({ writeOut, writeErr }),
      rawArgs,
      writeErr,
    );
  }

  try {
    const application = composeApplication(
      options.configurationPath ??
        resolveConfigurationPath(configurationPath),
      {
        ...(options.clock === undefined ? {} : { clock: options.clock }),
        writeOut,
        writeErr,
      },
    );
    if (remainingArgs.length === 0) {
      try {
        await startInteractive({
          createProgram: application.createProgram,
          service: application.service,
          tickMs: application.configuration.simulation.tickMs,
          telemetryIntervalMs: application.configuration.telemetryIntervalMs,
          ...(options.input === undefined ? {} : { input: options.input }),
          ...(options.output === undefined ? {} : { output: options.output }),
          writeOut,
          writeErr,
        });
      } finally {
        await application.close();
      }
      return 0;
    }

    try {
      return await runProgram(
        application.createProgram(),
        rawArgs,
        writeErr,
      );
    } finally {
      await application.close();
    }
  } catch (error) {
    writeErr(
      formatNesxpressedError(errorMessage(error, "unknown error.")),
    );
    return 1;
  }
}

if (isExecutedAsMain()) {
  void startCli().then((code) => {
    process.exitCode = code;
  });
}

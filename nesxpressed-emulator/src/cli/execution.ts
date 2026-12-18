import { CommanderError } from "commander";
import type { Command } from "commander";

import { DomainError } from "../domain/errors";
import { formatNesxpressedError } from "../lib/errors";
import { defaultWriteErr } from "../lib/io";

const SUCCESS_CODES = new Set([
  "commander.help",
  "commander.helpDisplayed",
  "commander.version",
]);

/**
 * Runs parsing and handlers without calling `process.exit`.
 * Returns the code for the composition root or the REPL.
 */
export async function runProgram(
  program: Command,
  args: string[],
  writeErr: (text: string) => void = defaultWriteErr,
): Promise<number> {
  try {
    await program.parseAsync(args, { from: "user" });
    return 0;
  } catch (error) {
    if (error instanceof CommanderError) {
      if (SUCCESS_CODES.has(error.code)) {
        return 0;
      }
      writeErr(formatNesxpressedError(error.message));
      return error.exitCode;
    }

    if (error instanceof DomainError) {
      writeErr(formatNesxpressedError(`[${error.code}] ${error.message}`));
      return 1;
    }

    if (error instanceof Error) {
      writeErr(formatNesxpressedError(error.message));
      return 1;
    }

    writeErr(formatNesxpressedError("unknown error."));
    return 1;
  }
}

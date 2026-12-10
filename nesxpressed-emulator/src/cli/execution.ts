import { CommanderError } from "commander";
import type { Command } from "commander";

import { DomainError } from "../domain/errors";

const SUCCESS_CODES = new Set([
  "commander.help",
  "commander.helpDisplayed",
  "commander.version",
]);

function defaultErrorWriter(text: string): void {
  process.stderr.write(text);
}

/**
 * Runs parsing and handlers without calling `process.exit`.
 * Returns the code for the composition root or the REPL.
 */
export async function runProgram(
  program: Command,
  args: string[],
  writeErr: (text: string) => void = defaultErrorWriter,
): Promise<number> {
  try {
    await program.parseAsync(args, { from: "user" });
    return 0;
  } catch (error) {
    if (error instanceof CommanderError) {
      if (SUCCESS_CODES.has(error.code)) {
        return 0;
      }
      writeErr(`nesxpressed: ${error.message}\n`);
      return error.exitCode;
    }

    if (error instanceof DomainError) {
      writeErr(`nesxpressed: [${error.code}] ${error.message}\n`);
      return 1;
    }

    if (error instanceof Error) {
      writeErr(`nesxpressed: ${error.message}\n`);
      return 1;
    }

    writeErr("nesxpressed: unknown error.\n");
    return 1;
  }
}

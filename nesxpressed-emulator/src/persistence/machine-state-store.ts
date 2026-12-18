import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { CoffeeMachine, MachineSnapshot } from "../domain/coffee-machine";
import { describe, formatNesxpressedError } from "../lib/errors";

/** True when the error is just a state file that does not exist yet. */
function isMissingFile(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}

/** Synchronous JSON snapshot storage attached to application state changes. */
export class MachineStateStore {
  private readonly statePath: string;
  private readonly writeErr: (text: string) => void;
  private lastSaved: string | undefined;

  public constructor(statePath: string, writeErr: (text: string) => void) {
    this.statePath = statePath;
    this.writeErr = writeErr;
  }

  /** Restores a valid file; a missing file is the normal first run, any
   * parse or invariant failure starts fresh with a warning. */
  public restore(machine: CoffeeMachine): void {
    try {
      const content = readFileSync(this.statePath, "utf8");
      machine.restore(JSON.parse(content) as unknown);
    } catch (error: unknown) {
      if (!isMissingFile(error)) {
        this.warn(
          `Cannot restore state "${this.statePath}": ${describe(error)}; `
            + "using configured initial state.",
        );
      }
    }
    this.lastSaved = JSON.stringify(machine.snapshot());
  }

  /** Writes each changed snapshot; repeated unchanged ticks stay no-ops. */
  public save(snapshot: Readonly<MachineSnapshot>): void {
    const serialized = JSON.stringify(snapshot);
    if (serialized === this.lastSaved) {
      return;
    }
    try {
      mkdirSync(dirname(this.statePath), { recursive: true });
      writeFileSync(this.statePath, `${serialized}\n`, "utf8");
      this.lastSaved = serialized;
    } catch (error: unknown) {
      this.warn(`Cannot save state "${this.statePath}": ${describe(error)}.`);
    }
  }

  private warn(message: string): void {
    this.writeErr(formatNesxpressedError(`persistence: ${message}`));
  }
}

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { CommanderError } from "commander";

import type { CliHandler } from "../src/application/coffee-service";
import { runProgram } from "../src/cli/execution";
import {
  createProgram,
  createStaticProgram,
  VERSION,
} from "../src/cli/program";
import type { ProvisionOptions } from "../src/cli/program";
import { DomainError } from "../src/domain/errors";

interface RecordedCommand {
  command: string;
  beverage?: string;
  amount?: number;
}

function createMockHandler(): {
  handler: CliHandler;
  calls: RecordedCommand[];
} {
  const calls: RecordedCommand[] = [];

  const handler: CliHandler = {
    status: () => {
      calls.push({ command: "status" });
    },
    powerOn: () => {
      calls.push({ command: "power-on" });
    },
    powerOff: () => {
      calls.push({ command: "power-off" });
    },
    brew: (options) => {
      calls.push({ command: "brew", beverage: options.beverage });
    },
    refillWater: (options) => {
      calls.push({ command: "refill-water", amount: options.amount });
    },
    refillCoffee: (options) => {
      calls.push({ command: "refill-coffee", amount: options.amount });
    },
    descale: () => {
      calls.push({ command: "descale" });
    },
  };

  return { handler, calls };
}

function createCli(handler: CliHandler): {
  program: ReturnType<typeof createProgram>;
  stdout: string[];
  stderr: string[];
} {
  const stdout: string[] = [];
  const stderr: string[] = [];

  const program = createProgram(handler, {
    writeOut: (text) => {
      stdout.push(text);
    },
    writeErr: (text) => {
      stderr.push(text);
    },
  });

  return { program, stdout, stderr };
}

async function run(
  handler: CliHandler,
  args: string[],
): Promise<{ stdout: string; stderr: string }> {
  const { program, stdout, stderr } = createCli(handler);
  await program.parseAsync(args, { from: "user" });
  return { stdout: stdout.join(""), stderr: stderr.join("") };
}

test("routes status, power-on, and power-off to handlers", async () => {
  for (const command of ["status", "power-on", "power-off"]) {
    const { handler, calls } = createMockHandler();
    await run(handler, [command]);
    assert.deepEqual(calls, [{ command }]);
  }
});

test("routes brew with the espresso beverage", async () => {
  const { handler, calls } = createMockHandler();

  await run(handler, ["brew", "--beverage", "espresso"]);

  assert.deepEqual(calls, [{ command: "brew", beverage: "espresso" }]);
});

test("routes refill-water with a positive amount", async () => {
  const { handler, calls } = createMockHandler();

  await run(handler, ["refill-water", "--amount", "250"]);

  assert.deepEqual(calls, [{ command: "refill-water", amount: 250 }]);
});

test("routes refill-coffee with a positive decimal amount", async () => {
  const { handler, calls } = createMockHandler();

  await run(handler, ["refill-coffee", "--amount", "12.5"]);

  assert.deepEqual(calls, [{ command: "refill-coffee", amount: 12.5 }]);
});

test("routes descale to its handler", async () => {
  const { handler, calls } = createMockHandler();

  await run(handler, ["descale"]);

  assert.deepEqual(calls, [{ command: "descale" }]);
});

for (const value of ["0", "-1", "abc", "Infinity", "NaN"]) {
  test(`rejects invalid amount "${value}"`, async () => {
    const { handler, calls } = createMockHandler();

    await assert.rejects(
      () => run(handler, ["refill-water", "--amount", value]),
      /invalid amount/,
    );
    assert.deepEqual(calls, []);
  });
}

test("rejects refill-water without --amount", async () => {
  const { handler, calls } = createMockHandler();

  await assert.rejects(
    () => run(handler, ["refill-water"]),
    /required option missing: --amount <number>/,
  );
  assert.deepEqual(calls, []);
});

test("rejects an invalid beverage", async () => {
  const { handler, calls } = createMockHandler();

  await assert.rejects(
    () => run(handler, ["brew", "--beverage", "latte"]),
    /invalid beverage: "latte"/,
  );
  assert.deepEqual(calls, []);
});

test("rejects brew without --beverage", async () => {
  const { handler, calls } = createMockHandler();

  await assert.rejects(
    () => run(handler, ["brew"]),
    /required option missing: --beverage <name>/,
  );
  assert.deepEqual(calls, []);
});

test("routes provision to the provisioning handler", async () => {
  const { handler } = createMockHandler();
  const provisioned: Array<{ deviceId: string }> = [];
  const program = createProgram(handler, {
    provision: (options: ProvisionOptions) => {
      provisioned.push({ deviceId: options.deviceId });
    },
    writeOut: () => {},
    writeErr: () => {},
  });

  await program.parseAsync(["provision", "--device-id", "dev-2"], {
    from: "user",
  });

  assert.deepEqual(provisioned, [{ deviceId: "dev-2" }]);
});

test("rejects provision without --device-id", async () => {
  const { handler, calls } = createMockHandler();
  const program = createProgram(handler, {
    provision: () => {},
    writeOut: () => {},
    writeErr: () => {},
  });

  await assert.rejects(
    () => program.parseAsync(["provision"], { from: "user" }),
    /required option missing: --device-id <id>/,
  );
  assert.deepEqual(calls, []);
});

test("rejects a device id that cannot be a thing name", async () => {
  const { handler } = createMockHandler();
  const program = createProgram(handler, {
    provision: () => {},
    writeOut: () => {},
    writeErr: () => {},
  });

  await assert.rejects(
    () => program.parseAsync(["provision", "--device-id", "../escape"], {
      from: "user",
    }),
    /invalid device id: "\.\.\/escape"/,
  );
});

test("handles an unknown command with an English error", async () => {
  const { handler, calls } = createMockHandler();

  await assert.rejects(
    () => run(handler, ["grind"]),
    (error: unknown) => {
      assert.ok(error instanceof CommanderError);
      assert.equal(error.code, "commander.unknownCommand");
      assert.match(error.message, /unknown command: "grind"/);
      return true;
    },
  );
  assert.deepEqual(calls, []);
});

test("shows automatic help with --help", async () => {
  const { handler } = createMockHandler();
  const { program, stdout, stderr } = createCli(handler);

  await assert.rejects(
    () => program.parseAsync(["--help"], { from: "user" }),
    (error: unknown) => {
      assert.ok(error instanceof CommanderError);
      assert.equal(error.code, "commander.helpDisplayed");
      return true;
    },
  );

  const output = stdout.join("");
  assert.match(output, /Usage: nesxpressed/);
  assert.match(output, /status/);
  assert.match(output, /power-on/);
  assert.match(output, /power-off/);
  assert.match(output, /brew/);
  assert.match(output, /refill-water/);
  assert.match(output, /refill-coffee/);
  assert.equal(stderr.join(""), "");
});

test("static program cannot execute commands through empty handlers", async () => {
  const program = createStaticProgram({
    writeOut: () => {},
    writeErr: () => {},
  });

  await assert.rejects(
    () => program.parseAsync(["status"], { from: "user" }),
    /Cannot execute commands without runtime composition/,
  );
});

test("CLI version is aligned with package.json", () => {
  const packageJson = JSON.parse(
    readFileSync(join(__dirname, "../../package.json"), "utf8"),
  ) as { version: string };

  assert.equal(VERSION, packageJson.version);
});

test("executor treats help and version as success without process.exit", async () => {
  for (const args of [["--help"], ["--version"]]) {
    const { handler } = createMockHandler();
    const { program, stdout, stderr } = createCli(handler);
    const code = await runProgram(program, args, (text) => {
      stderr.push(text);
    });

    assert.equal(code, 0);
    assert.equal(stderr.join(""), "");
    assert.ok(stdout.join("").length > 0);
  }
});

test("executor converts a parsing error to exit 1 without a stack", async () => {
  const { handler, calls } = createMockHandler();
  const { program, stderr } = createCli(handler);
  const code = await runProgram(
    program,
    ["refill-water", "--amount", "0"],
    (text) => {
      stderr.push(text);
    },
  );

  assert.equal(code, 1);
  assert.deepEqual(calls, []);
  assert.match(stderr.join(""), /invalid amount/);
  assert.doesNotMatch(stderr.join(""), /\n\s+at /);
});

test("executor exposes code and message from a domain error", async () => {
  const { handler } = createMockHandler();
  handler.status = () => {
    throw new DomainError("MACHINE_NOT_READY", "Machine is not ready.");
  };
  const { program, stderr } = createCli(handler);
  const code = await runProgram(program, ["status"], (text) => {
    stderr.push(text);
  });

  assert.equal(code, 1);
  assert.equal(
    stderr.join(""),
    "nesxpressed: [MACHINE_NOT_READY] Machine is not ready.\n",
  );
});

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";

import { AWS_IOT_ENDPOINT_VARIABLE } from "../src/config/configuration";
import {
  composeApplication,
  NESXPRESSED_CONFIG_VARIABLE,
} from "../src/composition";
import { startCli } from "../src/index";
import { FixedClock, projectFile } from "./support/helpers";

interface StartOverrides {
  configurationPath?: string;
  clock?: FixedClock;
}

/**
 * Writes a temp copy of the project config with console telemetry and
 * absolute certificate paths: hermetic composition, no network. The live
 * config.json switches to `aws` for real device runs, so tests must not
 * depend on that mode.
 */
async function withProjectConfigInConsoleMode(
  run: (path: string) => Promise<void>,
): Promise<void> {
  const raw = JSON.parse(
    readFileSync(projectFile("config.json"), "utf8"),
  ) as Record<string, unknown>;
  const directory = mkdtempSync(join("/tmp/opencode", "nesxpressed-console-"));
  const path = join(directory, "config.json");
  try {
    raw.telemetry = {
      mode: "console",
      topic: "devices/{deviceId}/telemetry",
      endpoint: null,
    };
    raw.certs = {
      factory: {
        certificate: projectFile("certs/factory/device.crt"),
        privateKey: projectFile("certs/factory/device.key"),
        ca: projectFile("certs/factory/ca.crt"),
      },
    };
    raw.provisioning = { deviceCertsDir: join(directory, "device-certs") };
    writeFileSync(path, JSON.stringify(raw), "utf8");
    await run(path);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function runOneShot(args: string[], overrides: StartOverrides = {}) {
  let stdout = "";
  let stderr = "";
  const code = await startCli(["node", "nesxpressed", ...args], {
    clock: overrides.clock ?? new FixedClock(),
    ...(overrides.configurationPath === undefined
      ? {}
      : { configurationPath: overrides.configurationPath }),
    writeOut: (text) => {
      stdout += text;
    },
    writeErr: (text) => {
      stderr += text;
    },
  });
  return { code, stdout, stderr };
}

test("a global --config option selects its configuration file", async () => {
  await withProjectConfigInConsoleMode(async (path) => {
    const result = await runOneShot(["--config", path, "status"]);

    assert.equal(result.code, 0);
    assert.equal(result.stderr, "");
    assert.equal(
      (JSON.parse(result.stdout) as { event: string }).event,
      "status",
    );
  });
});

test("the configuration environment variable is used without --config", async () => {
  await withProjectConfigInConsoleMode(async (path) => {
    const previous = process.env[NESXPRESSED_CONFIG_VARIABLE];
    try {
      process.env[NESXPRESSED_CONFIG_VARIABLE] = path;
      const result = await runOneShot(["status"]);

      assert.equal(result.code, 0);
      assert.equal(result.stderr, "");
      assert.equal(
        (JSON.parse(result.stdout) as { event: string }).event,
        "status",
      );
    } finally {
      if (previous === undefined) {
        delete process.env[NESXPRESSED_CONFIG_VARIABLE];
      } else {
        process.env[NESXPRESSED_CONFIG_VARIABLE] = previous;
      }
    }
  });
});

test("--config wins over the configuration environment variable", async () => {
  const missingPath = "/tmp/opencode/config-selected-by-cli.json";
  const previous = process.env[NESXPRESSED_CONFIG_VARIABLE];
  try {
    process.env[NESXPRESSED_CONFIG_VARIABLE] = "/tmp/opencode/config-selected-by-env.json";
    const result = await runOneShot(["--config", missingPath, "status"]);

    assert.equal(result.code, 1);
    assert.match(result.stderr, /config-selected-by-cli/);
    assert.doesNotMatch(result.stderr, /config-selected-by-env/);
  } finally {
    if (previous === undefined) {
      delete process.env[NESXPRESSED_CONFIG_VARIABLE];
    } else {
      process.env[NESXPRESSED_CONFIG_VARIABLE] = previous;
    }
  }
});

test("help and version tolerate and forward the --config option", async () => {
  const missingPath = "/tmp/opencode/config-does-not-exist.json";
  for (const args of [
    ["--config", missingPath, "--help"],
    ["--config", missingPath, "--version"],
  ]) {
    const result = await runOneShot(args);

    assert.equal(result.code, 0);
    assert.equal(result.stderr, "");
    if (args[2] === "--help") {
      assert.match(result.stdout, /Usage: nesxpressed/);
    } else {
      assert.equal(result.stdout.trim(), "0.1.0");
    }
  }
});

test("missing or empty --config argument is rejected before composition", async () => {
  for (const args of [
    ["--config"],
    ["--config", "--help"],
    ["--config=", "status"],
  ]) {
    const result = await runOneShot(args);

    assert.equal(result.code, 1);
    assert.equal(
      result.stderr,
      "nesxpressed: option '--config <path>' argument missing\n",
    );
  }
});

test("interactive mode starts when only --config is present", async () => {
  await withProjectConfigInConsoleMode(async (path) => {
    const input = new PassThrough();
    const output = new PassThrough();
    let stdout = "";
    let stderr = "";
    const startup = startCli(["node", "nesxpressed", "--config", path], {
      clock: new FixedClock(),
      input,
      output,
      writeOut: (text) => {
        stdout += text;
      },
      writeErr: (text) => {
        stderr += text;
      },
    });
    input.end("status\nexit\n");

    const code = await startup;
    assert.equal(code, 0);
    assert.equal(stderr, "");
    assert.match(stdout, /Interactive mode/);
    assert.match(stdout, /"event":"status"/);
  });
});

test("composition root creates and validates all collaborators", async () => {
  await withProjectConfigInConsoleMode(async (path) => {
    const application = composeApplication(path, {
      clock: new FixedClock(),
      writeOut: () => {},
      writeErr: () => {},
    });

    assert.equal(application.configuration.deviceId, "nesxpressed-device-0001");
    assert.equal(typeof application.createProgram, "function");
  });
});

test("one-shot status produces the real JSON for a single execution", async () => {
  await withProjectConfigInConsoleMode(async (path) => {
    const result = await runOneShot(["status"], { configurationPath: path });

    assert.equal(result.code, 0);
    assert.equal(result.stderr, "");
    assert.deepEqual(JSON.parse(result.stdout), {
      timestamp: "2027-01-01T00:00:00.000Z",
      event: "status",
      state: "off",
      waterMl: 750,
      coffeeG: 200,
      temperatureC: 20,
      espressosBrewed: 0,
    });
  });
});

test("one-shot brew completes the cycle and shows actual success", async () => {
  await withProjectConfigInConsoleMode(async (path) => {
    const result = await runOneShot(["brew", "--beverage", "espresso"], {
      configurationPath: path,
    });
    const telemetry = JSON.parse(result.stdout) as Record<string, unknown>;

    assert.equal(result.code, 0);
    assert.equal(result.stderr, "");
    assert.equal(telemetry.event, "brew_completed");
    assert.equal(telemetry.state, "ready");
    assert.equal(telemetry.temperatureC, 93);
    assert.equal(telemetry.waterMl, 720);
    assert.equal(telemetry.coffeeG, 192);
    assert.equal(telemetry.espressosBrewed, 1);
  });
});

test("help and version remain exit 0 through composition", async () => {
  const help = await runOneShot(["--help"]);
  const version = await runOneShot(["--version"]);

  assert.equal(help.code, 0);
  assert.match(help.stdout, /Usage: nesxpressed/);
  assert.equal(help.stderr, "");
  assert.equal(version.code, 0);
  assert.equal(version.stdout.trim(), "0.1.0");
  assert.equal(version.stderr, "");
});

test("help and version bypass missing configuration and expired certificates", async () => {
  const missingPath = "/tmp/opencode/config-does-not-exist.json";
  for (const args of [["--help"], ["--version"]]) {
    const missing = await runOneShot(args, { configurationPath: missingPath });
    const expired = await runOneShot(args, {
      clock: new FixedClock("2040-01-01T00:00:00.000Z"),
    });

    for (const result of [missing, expired]) {
      assert.equal(result.code, 0);
      assert.equal(result.stderr, "");
      if (args[0] === "--help") {
        assert.match(result.stdout, /Usage: nesxpressed/);
        assert.equal((result.stdout.match(/Usage:/g) ?? []).length, 1);
      } else {
        assert.equal(result.stdout.trim(), "0.1.0");
      }
    }
  }
});

test("command help bypasses runtime composition without duplicate output", async () => {
  for (const args of [["brew", "--help"], ["help", "brew"]]) {
    const result = await runOneShot(args, {
      configurationPath: "/tmp/opencode/config-does-not-exist.json",
    });

    assert.equal(result.code, 0);
    assert.equal(result.stderr, "");
    assert.match(result.stdout, /Usage: nesxpressed brew/);
    assert.equal((result.stdout.match(/Usage:/g) ?? []).length, 1);
  }
});

test("domain and parsing errors exit 1 without a stack", async () => {
  await withProjectConfigInConsoleMode(async (path) => {
    const domain = await runOneShot(["refill-water", "--amount", "251"], {
      configurationPath: path,
    });
    const parsing = await runOneShot(["refill-water", "--amount", "0"], {
      configurationPath: path,
    });

    assert.equal(domain.code, 1);
    assert.match(domain.stderr, /\[WATER_CAPACITY_EXCEEDED\]/);
    assert.doesNotMatch(domain.stderr, /\n\s+at /);
    assert.equal(domain.stdout, "");
    assert.equal(parsing.code, 1);
    assert.match(parsing.stderr, /invalid amount/);
    assert.doesNotMatch(parsing.stderr, /\n\s+at /);
  });
});

test("aws telemetry mode without an endpoint fails at startup", async () => {
  const raw = JSON.parse(
    readFileSync(projectFile("config.json"), "utf8"),
  ) as Record<string, unknown>;
  raw.telemetry = {
    mode: "aws",
    topic: "devices/{deviceId}/telemetry",
    endpoint: null,
  };
  const directory = mkdtempSync(join("/tmp/opencode", "nesxpressed-aws-"));
  const path = join(directory, "config.json");
  const previous = process.env[AWS_IOT_ENDPOINT_VARIABLE];
  try {
    writeFileSync(path, JSON.stringify(raw), "utf8");
    delete process.env[AWS_IOT_ENDPOINT_VARIABLE];

    const result = await runOneShot(["status"], { configurationPath: path });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /telemetry\.endpoint/);
    assert.match(result.stderr, new RegExp(AWS_IOT_ENDPOINT_VARIABLE));
    assert.doesNotMatch(result.stderr, /\n\s+at /);
    assert.equal(result.stdout, "");
  } finally {
    if (previous !== undefined) {
      process.env[AWS_IOT_ENDPOINT_VARIABLE] = previous;
    }
    rmSync(directory, { recursive: true, force: true });
  }
});

test("aws mode with a missing device certificate warns at connect time without failing composition", async () => {
  const raw = JSON.parse(
    readFileSync(projectFile("config.json"), "utf8"),
  ) as Record<string, unknown>;
  const directory = mkdtempSync(join("/tmp/opencode", "nesxpressed-missing-cert-"));
  const path = join(directory, "config.json");
  try {
    raw.telemetry = {
      mode: "aws",
      topic: "devices/{deviceId}/telemetry",
      endpoint: "example.iot.eu-west-1.amazonaws.com",
    };
    raw.provisioning = { deviceCertsDir: join(directory, "device-certs") };
    raw.certs = {
      factory: {
        certificate: projectFile("certs/factory/device.crt"),
        privateKey: projectFile("certs/factory/device.key"),
        ca: projectFile("certs/factory/ca.crt"),
      },
    };
    writeFileSync(path, JSON.stringify(raw), "utf8");

    const application = composeApplication(path, {
      clock: new FixedClock(),
      writeOut: () => {},
      writeErr: () => {},
    });
    assert.equal(application.configuration.telemetry.mode, "aws");
    await application.close();

    const result = await runOneShot(["status"], { configurationPath: path });

    assert.equal(result.code, 0);
    assert.match(
      result.stderr,
      /Device certificate for "nesxpressed-device-0001" not found/,
    );
    assert.match(
      result.stderr,
      /npm start -- provision --device-id nesxpressed-device-0001/,
    );
    // AWS mode is the only destination: the dropped telemetry produces no stdout.
    assert.equal(result.stdout, "");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("provision runs even when no device certificate exists yet", async () => {
  const raw = JSON.parse(
    readFileSync(projectFile("config.json"), "utf8"),
  ) as Record<string, unknown>;
  const directory = mkdtempSync(join("/tmp/opencode", "nesxpressed-provision-"));
  const path = join(directory, "config.json");
  try {
    raw.telemetry = {
      mode: "aws",
      topic: "devices/{deviceId}/telemetry",
      endpoint: "example.iot.eu-west-1.amazonaws.com",
    };
    raw.provisioning = { deviceCertsDir: join(directory, "device-certs") };
    raw.certs = {
      factory: {
        certificate: projectFile("certs/factory/device.crt"),
        privateKey: projectFile("certs/factory/device.key"),
        ca: projectFile("certs/factory/ca.crt"),
      },
    };
    writeFileSync(path, JSON.stringify(raw), "utf8");

    const result = await runOneShot(
      ["provision", "--device-id", "nesxpressed-device-0002"],
      { configurationPath: path },
    );

    assert.equal(result.code, 1);
    // It reached the provisioning exchange: the claim material is missing.
    assert.match(result.stderr, /Claim certificate not found/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a configuration error does not produce a stack", async () => {
  const result = await runOneShot(["status"], {
    configurationPath: "/tmp/opencode/config-does-not-exist.json",
  });

  assert.equal(result.code, 1);
  assert.match(result.stderr, /Cannot read configuration/);
  assert.doesNotMatch(result.stderr, /\n\s+at /);
  assert.equal(result.stdout, "");
});

test("two one-shot executions do not share persistence", async () => {
  await withProjectConfigInConsoleMode(async (path) => {
    const first = await runOneShot(["brew", "--beverage", "espresso"], {
      configurationPath: path,
    });
    const second = await runOneShot(["status"], { configurationPath: path });

    assert.equal(
      (JSON.parse(first.stdout) as { espressosBrewed: number }).espressosBrewed,
      1,
    );
    assert.equal(
      (JSON.parse(second.stdout) as { espressosBrewed: number }).espressosBrewed,
      0,
    );
  });
});

test("scripted input crosses the REPL with one machine and closes timers", async () => {
  await withProjectConfigInConsoleMode(async (path) => {
    const input = new PassThrough();
    const output = new PassThrough();
    let stdout = "";
    let stderr = "";
    const startup = startCli(["node", "nesxpressed"], {
      clock: new FixedClock(),
      configurationPath: path,
      input,
      output,
      writeOut: (text) => {
        stdout += text;
      },
      writeErr: (text) => {
        stderr += text;
      },
    });
    input.end("power-on\nstatus\nexit\n");

    const code = await startup;
    assert.equal(code, 0);
    assert.equal(stderr, "");
    assert.match(stdout, /Interactive mode/);
    const documents = stdout
      .split("\n")
      .filter((line) => line.startsWith("{"))
      .map((line) => {
        const document = JSON.parse(line) as { event: string; state: string };
        return { event: document.event, state: document.state };
      });
    assert.deepEqual(documents, [
      { event: "power_on", state: "heating" },
      { event: "status", state: "heating" },
    ]);
  });
});

test("EOF closes the REPL only after completing received lines", async () => {
  await withProjectConfigInConsoleMode(async (path) => {
    const input = new PassThrough();
    const output = new PassThrough();
    let stdout = "";
    let stderr = "";
    const startup = startCli(["node", "nesxpressed"], {
      clock: new FixedClock(),
      configurationPath: path,
      input,
      output,
      writeOut: (text) => {
        stdout += text;
      },
      writeErr: (text) => {
        stderr += text;
      },
    });
    input.end("status\n");

    assert.equal(await startup, 0);
    assert.equal(stderr, "");
    assert.match(stdout, /"event":"status"/);
  });
});

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

import {
  AWS_IOT_ENDPOINT_VARIABLE,
  ConfigurationError,
  DEFAULT_TELEMETRY_TOPIC,
  loadConfiguration,
  MAX_TIMER_INTERVAL_MS,
} from "../src/config/configuration";
import { projectFile } from "./support/helpers";

function validConfiguration() {
  return {
    deviceId: "config-test-device",
    telemetryIntervalMs: 5000,
    machine: {
      ambientTemperatureC: 20,
      targetTemperatureC: 93,
      heatingRateCPerSecond: 10,
      waterCapacityMl: 1000,
      coffeeCapacityG: 250,
      initialWaterMl: 750,
      initialCoffeeG: 200,
    },
    espressoRecipe: {
      waterMl: 30,
      coffeeG: 8,
      durationMs: 3000,
    },
    simulation: { tickMs: 1000 },
    certs: {
      factory: {
        certificate: "fixture/device.crt",
        privateKey: "fixture/device.key",
        ca: "fixture/ca.crt",
      },
    },
  };
}

function withFile(content: string, verify: (path: string) => void): void {
  const directory = mkdtempSync(join("/tmp/opencode", "nesxpressed-config-"));
  const path = join(directory, "config.json");
  try {
    writeFileSync(path, content, "utf8");
    verify(path);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function withConfiguration(
  configuration: unknown,
  verify: (path: string) => void,
): void {
  withFile(JSON.stringify(configuration), verify);
}

function withEnvironment(value: string | undefined, verify: () => void): void {
  const previous = process.env[AWS_IOT_ENDPOINT_VARIABLE];
  try {
    if (value === undefined) {
      delete process.env[AWS_IOT_ENDPOINT_VARIABLE];
    } else {
      process.env[AWS_IOT_ENDPOINT_VARIABLE] = value;
    }
    verify();
  } finally {
    if (previous === undefined) {
      delete process.env[AWS_IOT_ENDPOINT_VARIABLE];
    } else {
      process.env[AWS_IOT_ENDPOINT_VARIABLE] = previous;
    }
  }
}

function withAwsTelemetry(
  telemetry: Record<string, unknown>,
  verify: (path: string) => void,
): void {
  const configuration = validConfiguration();
  Reflect.set(configuration, "telemetry", telemetry);
  withConfiguration(configuration, verify);
}

test("loads project configuration and validates real values", () => {
  // The project config uses telemetry mode "aws" without a file endpoint:
  // the environment supplies it, exactly like a real device run.
  withEnvironment("project-test-endpoint", () => {
    const configuration = loadConfiguration(projectFile("config.json"));

    assert.equal(configuration.deviceId, "nesxpressed-device-0001");
    assert.equal(configuration.machine.targetTemperatureC, 93);
    assert.equal(configuration.machine.recipe.durationMs, 3000);
    assert.ok(Object.isFrozen(configuration.machine));
  });
});

test("resolves certificates relative to the config file instead of cwd", () => {
  withConfiguration(validConfiguration(), (path) => {
    const configuration = loadConfiguration(path);
    const base = resolve(path, "..");

    assert.equal(
      configuration.certs.factory.certificate,
      join(base, "fixture/device.crt"),
    );
    assert.equal(
      configuration.certs.factory.privateKey,
      join(base, "fixture/device.key"),
    );
    assert.equal(configuration.certs.factory.ca, join(base, "fixture/ca.crt"));
    assert.ok(configuration.certs.factory.certificate.startsWith("/"));
  });
});

const numericFields = [
  ["root", "telemetryIntervalMs"],
  ["machine", "ambientTemperatureC"],
  ["machine", "targetTemperatureC"],
  ["machine", "heatingRateCPerSecond"],
  ["machine", "waterCapacityMl"],
  ["machine", "coffeeCapacityG"],
  ["machine", "initialWaterMl"],
  ["machine", "initialCoffeeG"],
  ["espressoRecipe", "waterMl"],
  ["espressoRecipe", "coffeeG"],
  ["espressoRecipe", "durationMs"],
  ["simulation", "tickMs"],
] as const;

for (const [group, field] of numericFields) {
  for (const value of [0, -1]) {
    test(`rejects ${group}.${field} with value ${value}`, () => {
      const configuration = validConfiguration();
      const destination =
        group === "root"
          ? configuration
          : (Reflect.get(configuration, group) as object);
      Reflect.set(destination, field, value);

      withConfiguration(configuration, (path) => {
        assert.throws(
          () => loadConfiguration(path),
          (error: unknown) => {
            assert.ok(error instanceof ConfigurationError);
            assert.match(error.message, new RegExp(`${field}`));
            assert.match(error.message, /finite, positive/);
            assert.match(error.message, /received value/);
            return true;
          },
        );
      });
    });
  }
}

test("accepts timer interval boundaries", () => {
  for (const group of ["root", "simulation"] as const) {
    for (const value of [1, MAX_TIMER_INTERVAL_MS]) {
      const configuration = validConfiguration();
      const field = group === "root" ? "telemetryIntervalMs" : "tickMs";
      const destination = group === "root" ? configuration : configuration.simulation;
      Reflect.set(destination, field, value);

      withConfiguration(configuration, (path) => {
        const loaded = loadConfiguration(path);
        assert.equal(
          group === "root"
            ? loaded.telemetryIntervalMs
            : loaded.simulation.tickMs,
          value,
        );
      });
    }
  }
});

test("rejects fractional and overflowing timer intervals", () => {
  for (const group of ["root", "simulation"] as const) {
    for (const value of [1.5, MAX_TIMER_INTERVAL_MS + 1]) {
      const configuration = validConfiguration();
      const field = group === "root" ? "telemetryIntervalMs" : "tickMs";
      const destination = group === "root" ? configuration : configuration.simulation;
      Reflect.set(destination, field, value);

      withConfiguration(configuration, (path) => {
        assert.throws(
          () => loadConfiguration(path),
          (error: unknown) => {
            assert.ok(error instanceof ConfigurationError);
            assert.match(error.message, new RegExp(field));
            assert.match(error.message, /integer between 1 and 2147483647/);
            return true;
          },
        );
      });
    }
  }
});

test("rejects a non-finite number serialized as null with a clear field", () => {
  const configuration = validConfiguration();
  Reflect.set(configuration.simulation, "tickMs", Number.NaN);

  withConfiguration(configuration, (path) => {
    assert.throws(
      () => loadConfiguration(path),
      /simulation\.tickMs.*finite, positive number/,
    );
  });
});

test("rejects initial water and coffee above capacity", () => {
  for (const field of ["initialWaterMl", "initialCoffeeG"] as const) {
    const configuration = validConfiguration();
    Reflect.set(configuration.machine, field, 10000);
    withConfiguration(configuration, (path) => {
      assert.throws(() => loadConfiguration(path), new RegExp(field));
    });
  }
});

test("rejects temperatures and recipes inconsistent with limits", () => {
  const invalidTarget = validConfiguration();
  invalidTarget.machine.targetTemperatureC = 20;
  withConfiguration(invalidTarget, (path) => {
    assert.throws(() => loadConfiguration(path), /targetTemperatureC/);
  });

  const invalidRecipe = validConfiguration();
  invalidRecipe.espressoRecipe.waterMl = 1001;
  withConfiguration(invalidRecipe, (path) => {
    assert.throws(() => loadConfiguration(path), /espressoRecipe\.waterMl/);
  });
});

test("rejects empty deviceId and certificate paths", () => {
  const withoutDevice = validConfiguration();
  withoutDevice.deviceId = "   ";
  withConfiguration(withoutDevice, (path) => {
    assert.throws(() => loadConfiguration(path), /deviceId.*non-empty string/);
  });

  const withoutCertificate = validConfiguration();
  withoutCertificate.certs.factory.certificate = "";
  withConfiguration(withoutCertificate, (path) => {
    assert.throws(
      () => loadConfiguration(path),
      /certs\.factory\.certificate.*non-empty string/,
    );
  });
});

test("defaults telemetry to console and resolves default provisioning paths", () => {
  withConfiguration(validConfiguration(), (path) => {
    const configuration = loadConfiguration(path);
    const base = resolve(path, "..");

    assert.equal(configuration.telemetry.mode, "console");
    assert.equal(configuration.telemetry.topic, DEFAULT_TELEMETRY_TOPIC);
    assert.equal(configuration.telemetry.endpoint, undefined);
    assert.equal(configuration.persistence, undefined);
    assert.equal(
      configuration.provisioning.provisioningTemplate,
      "nexpressed-fleet-provisioning",
    );
    assert.equal(
      configuration.provisioning.claimCertPath,
      join(base, "certs/claim/cert.pem"),
    );
    assert.equal(
      configuration.provisioning.claimKeyPath,
      join(base, "certs/claim/key.pem"),
    );
    assert.equal(
      configuration.provisioning.rootCAPath,
      join(base, "certs/aws/AmazonRootCA1.pem"),
    );
    assert.equal(
      configuration.provisioning.deviceCertsDir,
      join(base, "certs/device"),
    );
  });
});

test("loads the project telemetry section in aws mode", () => {
  // The project config file has no telemetry.endpoint: the environment
  // variable must supply it, like the local device run does.
  withEnvironment("project-test-endpoint", () => {
    const configuration = loadConfiguration(projectFile("config.json"));

    assert.equal(configuration.telemetry.mode, "aws");
    assert.equal(configuration.telemetry.topic, DEFAULT_TELEMETRY_TOPIC);
    if (configuration.telemetry.mode !== "aws") {
      throw new Error("unreachable: mode already asserted");
    }
    assert.equal(configuration.telemetry.endpoint, "project-test-endpoint");
  });
});

test("loads provisioning overrides relative to the config file", () => {
  const configuration = validConfiguration();
  Reflect.set(configuration, "provisioning", {
    provisioningTemplate: "custom-template",
    claimCertPath: "claim/cert.pem",
    claimKeyPath: "claim/key.pem",
    rootCAPath: "claim/AmazonRootCA1.pem",
    deviceCertsDir: "devices",
  });
  withConfiguration(configuration, (path) => {
    const loaded = loadConfiguration(path);
    const base = resolve(path, "..");

    assert.equal(loaded.provisioning.provisioningTemplate, "custom-template");
    assert.equal(
      loaded.provisioning.claimCertPath,
      join(base, "claim/cert.pem"),
    );
    assert.equal(loaded.provisioning.claimKeyPath, join(base, "claim/key.pem"));
    assert.equal(
      loaded.provisioning.rootCAPath,
      join(base, "claim/AmazonRootCA1.pem"),
    );
    assert.equal(loaded.provisioning.deviceCertsDir, join(base, "devices"));
  });
});

test("rejects an empty provisioning path", () => {
  const configuration = validConfiguration();
  Reflect.set(configuration, "provisioning", { claimCertPath: "   " });
  withConfiguration(configuration, (path) => {
    assert.throws(
      () => loadConfiguration(path),
      /provisioning\.claimCertPath.*non-empty string/,
    );
  });
});

test("loads persistence.statePath relative to the config file", () => {
  const configuration = validConfiguration();
  Reflect.set(configuration, "persistence", {
    statePath: "  state/machine.json  ",
  });
  withConfiguration(configuration, (path) => {
    const loaded = loadConfiguration(path);

    assert.equal(
      loaded.persistence?.statePath,
      join(resolve(path, ".."), "state/machine.json"),
    );
    assert.ok(Object.isFrozen(loaded.persistence));
  });
});

test("an empty persistence section leaves persistence disabled", () => {
  const configuration = validConfiguration();
  Reflect.set(configuration, "persistence", {});
  withConfiguration(configuration, (path) => {
    assert.equal(loadConfiguration(path).persistence, undefined);
  });
});

test("rejects invalid persistence sections and state paths", () => {
  const invalidSection = validConfiguration();
  Reflect.set(invalidSection, "persistence", []);
  withConfiguration(invalidSection, (path) => {
    assert.throws(
      () => loadConfiguration(path),
      /field "persistence" must be a JSON object; received value/,
    );
  });

  for (const statePath of ["", "   ", 42]) {
    const configuration = validConfiguration();
    Reflect.set(configuration, "persistence", { statePath });
    withConfiguration(configuration, (path) => {
      assert.throws(
        () => loadConfiguration(path),
        /persistence\.statePath.*non-empty string.*received value/,
      );
    });
  }
});

test("rejects an unknown telemetry mode", () => {
  withAwsTelemetry({ mode: "kinesis" }, (path) => {
    assert.throws(
      () => loadConfiguration(path),
      /telemetry\.mode.*"console" or "aws"/,
    );
  });
});

test("rejects a topic template with unknown placeholders", () => {
  withAwsTelemetry({ mode: "console", topic: "devices/{thing}/t" }, (path) => {
    assert.throws(
      () => loadConfiguration(path),
      /telemetry\.topic.*"\{deviceId\}" placeholder/,
    );
  });
});

test("aws mode requires an endpoint from config or environment", () => {
  withAwsTelemetry({ mode: "aws", topic: "devices/{deviceId}/t" }, (path) => {
    withEnvironment(undefined, () => {
      assert.throws(
        () => loadConfiguration(path),
        new RegExp(
          `telemetry\\.endpoint.*required.*${AWS_IOT_ENDPOINT_VARIABLE}`,
        ),
      );
    });
  });
});

test("aws mode falls back to AWS_IOT_ENDPOINT", () => {
  withAwsTelemetry({ mode: "aws" }, (path) => {
    withEnvironment("  example.iot.eu-west-1.amazonaws.com  ", () => {
      const configuration = loadConfiguration(path);
      assert.equal(
        configuration.telemetry.mode === "aws"
          ? configuration.telemetry.endpoint
          : undefined,
        "example.iot.eu-west-1.amazonaws.com",
      );
    });
  });
});

test("configured endpoint wins over AWS_IOT_ENDPOINT", () => {
  withAwsTelemetry(
    { mode: "aws", endpoint: "configured.iot.eu-west-1.amazonaws.com" },
    (path) => {
      withEnvironment("environment.iot.eu-west-1.amazonaws.com", () => {
        const configuration = loadConfiguration(path);
        assert.equal(
          configuration.telemetry.mode === "aws"
            ? configuration.telemetry.endpoint
            : undefined,
          "configured.iot.eu-west-1.amazonaws.com",
        );
      });
    },
  );
});

test("rejects an empty telemetry endpoint string", () => {
  withAwsTelemetry({ mode: "aws", endpoint: "   " }, (path) => {
    assert.throws(
      () => loadConfiguration(path),
      /telemetry\.endpoint.*non-empty string/,
    );
  });
});

test("reports malformed JSON, non-object root, and missing file", () => {
  withFile("{ not-json", (path) => {
    assert.throws(() => loadConfiguration(path), /Invalid JSON/);
  });
  withFile("[]", (path) => {
    assert.throws(() => loadConfiguration(path), /field "root"/);
  });
  assert.throws(
    () => loadConfiguration("/tmp/opencode/nesxpressed-missing.json"),
    /Cannot read configuration/,
  );
});

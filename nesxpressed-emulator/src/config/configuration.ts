import { readFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";

import { findMachineConstraintViolation } from "../domain/coffee-machine";
import type {
  MachineConfiguration,
  MachineConstraintViolation,
} from "../domain/coffee-machine";
import {
  isFinitePositive,
  isValidTimerInterval,
  MAX_TIMER_INTERVAL_MS,
} from "../lib/validation";

export { MAX_TIMER_INTERVAL_MS };

/** Default maintenance thresholds, used when the config omits the section. */
export const DEFAULT_MAINTENANCE_SETTINGS = {
  descaleBrews: 200,
  boilerServiceHours: 1000,
} as const;

export interface FactoryCertificatePaths {
  readonly certificate: string;
  readonly privateKey: string;
  readonly ca: string;
}

/** Validated fleet provisioning section, with absolute paths. */
export interface ProvisioningConfiguration {
  readonly provisioningTemplate: string;
  readonly claimCertPath: string;
  readonly claimKeyPath: string;
  readonly rootCAPath: string;
  readonly deviceCertsDir: string;
}

/** Default fleet provisioning settings, relative to the configuration file. */
export const DEFAULT_PROVISIONING_SETTINGS: Readonly<ProvisioningConfiguration> = {
  provisioningTemplate: "nexpressed-fleet-provisioning",
  claimCertPath: "certs/claim/cert.pem",
  claimKeyPath: "certs/claim/key.pem",
  rootCAPath: "certs/aws/AmazonRootCA1.pem",
  deviceCertsDir: "certs/device",
};

/** Selected telemetry destination; only `aws` needs a cloud endpoint. */
export type TelemetryMode = "console" | "aws";

/** Default topic template; `{deviceId}` is expanded at publish time. */
export const DEFAULT_TELEMETRY_TOPIC = "devices/{deviceId}/telemetry";

/** Endpoint variable used when the configuration file omits it. */
export const AWS_IOT_ENDPOINT_VARIABLE = "AWS_IOT_ENDPOINT";

/**
 * Validated telemetry section. The union makes the endpoint mandatory only in
 * `aws` mode, so the composition root never narrows a partial value.
 */
export type TelemetryConfiguration =
  | {
      readonly mode: "console";
      readonly topic: string;
      readonly endpoint: undefined;
    }
  | {
      readonly mode: "aws";
      readonly topic: string;
      readonly endpoint: string;
    };

/** Optional JSON snapshot storage, resolved relative to the configuration file. */
export interface PersistenceConfiguration {
  readonly statePath: string;
}

/** Complete validated configuration with absolute paths. */
export interface ApplicationConfiguration {
  readonly filePath: string;
  readonly deviceId: string;
  readonly telemetryIntervalMs: number;
  readonly telemetry: TelemetryConfiguration;
  readonly machine: MachineConfiguration;
  readonly simulation: {
    readonly tickMs: number;
  };
  readonly certs: {
    readonly factory: FactoryCertificatePaths;
  };
  readonly provisioning: ProvisioningConfiguration;
  readonly persistence: PersistenceConfiguration | undefined;
}

export class ConfigurationError extends Error {
  public readonly code = "INVALID_CONFIGURATION";

  public constructor(message: string) {
    super(message);
    this.name = "ConfigurationError";
  }
}

type JsonObject = Record<string, unknown>;

function asObject(value: unknown, field: string): JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw invalidField(field, value, "a JSON object");
  }
  return value as JsonObject;
}

function invalidField(
  field: string,
  value: unknown,
  expected: string,
): ConfigurationError {
  let representation: string;
  try {
    representation = JSON.stringify(value) ?? String(value);
  } catch {
    representation = String(value);
  }
  return new ConfigurationError(
    `Invalid configuration: field "${field}" must be ${expected}; received value: ${representation}.`,
  );
}

function positiveNumber(
  object: JsonObject,
  key: string,
  path: string,
): number {
  const value = object[key];
  if (!isFinitePositive(value)) {
    throw invalidField(path, value, "a finite, positive number");
  }
  return value;
}

/** Positive number for an optional key: absent or null means undefined. */
function optionalPositive(
  object: JsonObject | undefined,
  key: string,
  path: string,
): number | undefined {
  const value = object?.[key];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (!isFinitePositive(value)) {
    throw invalidField(path, value, "a finite, positive number");
  }
  return value;
}

function timerInterval(
  object: JsonObject,
  key: string,
  path: string,
): number {
  const value = positiveNumber(object, key, path);
  if (!isValidTimerInterval(value)) {
    throw invalidField(
      path,
      value,
      `an integer between 1 and ${MAX_TIMER_INTERVAL_MS}`,
    );
  }
  return value;
}

function nonEmptyString(
  object: JsonObject,
  key: string,
  path: string,
): string {
  const value = object[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw invalidField(path, value, "a non-empty string");
  }
  return value.trim();
}

function optionalObject(value: unknown, field: string): JsonObject | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  return asObject(value, field);
}

function optionalNonEmptyString(
  object: JsonObject | undefined,
  key: string,
  path: string,
): string | undefined {
  const value = object?.[key];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "string" || value.trim().length === 0) {
    throw invalidField(path, value, "a non-empty string");
  }
  return value.trim();
}

function resolvedPath(base: string, path: string): string {
  return isAbsolute(path) ? resolve(path) : resolve(base, path);
}

function telemetryMode(object: JsonObject | undefined): TelemetryMode {
  const value = object?.mode;
  if (value === undefined) {
    return "console";
  }
  if (value !== "console" && value !== "aws") {
    throw invalidField("telemetry.mode", value, '"console" or "aws"');
  }
  return value;
}

function telemetryTopic(object: JsonObject | undefined): string {
  const topic =
    optionalNonEmptyString(object, "topic", "telemetry.topic") ??
    DEFAULT_TELEMETRY_TOPIC;
  if (/[{}]/.test(topic.replaceAll("{deviceId}", ""))) {
    throw new ConfigurationError(
      `Invalid configuration: field "telemetry.topic" may only use the "{deviceId}" placeholder; received value: ${JSON.stringify(topic)}.`,
    );
  }
  return topic;
}

/** Resolves a provisioning path with its default relative to the config file. */
function provisioningPath(
  object: JsonObject | undefined,
  key: "claimCertPath" | "claimKeyPath" | "rootCAPath" | "deviceCertsDir",
  base: string,
): string {
  return resolvedPath(
    base,
    optionalNonEmptyString(object, key, `provisioning.${key}`) ??
      DEFAULT_PROVISIONING_SETTINGS[key],
  );
}

/** Resolves the provisioning template name with its default. */
function provisioningTemplate(object: JsonObject | undefined): string {
  return (
    optionalNonEmptyString(
      object,
      "provisioningTemplate",
      "provisioning.provisioningTemplate",
    ) ?? DEFAULT_PROVISIONING_SETTINGS.provisioningTemplate
  );
}

/** Prefers the configured endpoint, then the environment variable. */
function awsEndpoint(configured: string | undefined): string {
  if (configured !== undefined) {
    return configured;
  }
  const fromEnvironment = process.env[AWS_IOT_ENDPOINT_VARIABLE]?.trim();
  if (fromEnvironment !== undefined && fromEnvironment.length > 0) {
    return fromEnvironment;
  }
  throw new ConfigurationError(
    `Invalid configuration: field "telemetry.endpoint" is required when "telemetry.mode" is "aws"; set it in the configuration file or in the ${AWS_IOT_ENDPOINT_VARIABLE} environment variable.`,
  );
}

function machineConstraintError(
  violation: MachineConstraintViolation,
  machine: Readonly<MachineConfiguration>,
): ConfigurationError {
  const messages: Readonly<Record<MachineConstraintViolation, string>> = {
    targetTemperature:
      `Invalid configuration: field "machine.targetTemperatureC" (${machine.targetTemperatureC}) must be greater than "machine.ambientTemperatureC" (${machine.ambientTemperatureC}).`,
    initialWater:
      `Invalid configuration: field "machine.initialWaterMl" (${machine.initialWaterMl}) cannot exceed "machine.waterCapacityMl" (${machine.waterCapacityMl}).`,
    initialCoffee:
      `Invalid configuration: field "machine.initialCoffeeG" (${machine.initialCoffeeG}) cannot exceed "machine.coffeeCapacityG" (${machine.coffeeCapacityG}).`,
    recipeWater:
      `Invalid configuration: field "espressoRecipe.waterMl" (${machine.recipe.waterMl}) cannot exceed "machine.waterCapacityMl" (${machine.waterCapacityMl}).`,
    recipeCoffee:
      `Invalid configuration: field "espressoRecipe.coffeeG" (${machine.recipe.coffeeG}) cannot exceed "machine.coffeeCapacityG" (${machine.coffeeCapacityG}).`,
  };
  return new ConfigurationError(messages[violation]);
}

/** Parses the optional maintenance thresholds with their defaults. */
function parseMaintenance(
  machineJson: JsonObject,
): MachineConfiguration["maintenance"] {
  const maintenanceJson = optionalObject(
    machineJson.maintenance,
    "machine.maintenance",
  );
  return {
    descaleBrews:
      optionalPositive(
        maintenanceJson,
        "descaleBrews",
        "machine.maintenance.descaleBrews",
      ) ?? DEFAULT_MAINTENANCE_SETTINGS.descaleBrews,
    boilerServiceHours:
      optionalPositive(
        maintenanceJson,
        "boilerServiceHours",
        "machine.maintenance.boilerServiceHours",
      ) ?? DEFAULT_MAINTENANCE_SETTINGS.boilerServiceHours,
  };
}

/** Parses the machine and recipe sections and checks their cross-field limits. */
function parseMachine(
  machineJson: JsonObject,
  recipeJson: JsonObject,
): MachineConfiguration {
  const machine: MachineConfiguration = {
    ambientTemperatureC: positiveNumber(
      machineJson,
      "ambientTemperatureC",
      "machine.ambientTemperatureC",
    ),
    targetTemperatureC: positiveNumber(
      machineJson,
      "targetTemperatureC",
      "machine.targetTemperatureC",
    ),
    heatingRateCPerSecond: positiveNumber(
      machineJson,
      "heatingRateCPerSecond",
      "machine.heatingRateCPerSecond",
    ),
    waterCapacityMl: positiveNumber(
      machineJson,
      "waterCapacityMl",
      "machine.waterCapacityMl",
    ),
    coffeeCapacityG: positiveNumber(
      machineJson,
      "coffeeCapacityG",
      "machine.coffeeCapacityG",
    ),
    initialWaterMl: positiveNumber(
      machineJson,
      "initialWaterMl",
      "machine.initialWaterMl",
    ),
    initialCoffeeG: positiveNumber(
      machineJson,
      "initialCoffeeG",
      "machine.initialCoffeeG",
    ),
    recipe: {
      waterMl: positiveNumber(
        recipeJson,
        "waterMl",
        "espressoRecipe.waterMl",
      ),
      coffeeG: positiveNumber(
        recipeJson,
        "coffeeG",
        "espressoRecipe.coffeeG",
      ),
      durationMs: positiveNumber(
        recipeJson,
        "durationMs",
        "espressoRecipe.durationMs",
      ),
    },
    maintenance: parseMaintenance(machineJson),
  };

  const violation = findMachineConstraintViolation(machine);
  if (violation !== undefined) {
    throw machineConstraintError(violation, machine);
  }
  return machine;
}

/** Parses the optional telemetry section, requiring an endpoint only for aws. */
function parseTelemetry(
  telemetryJson: JsonObject | undefined,
): TelemetryConfiguration {
  const mode = telemetryMode(telemetryJson);
  const topic = telemetryTopic(telemetryJson);
  if (mode === "aws") {
    return {
      mode,
      topic,
      endpoint: awsEndpoint(
        optionalNonEmptyString(
          telemetryJson,
          "endpoint",
          "telemetry.endpoint",
        ),
      ),
    };
  }
  return { mode, topic, endpoint: undefined };
}

/** Parses the factory certificate paths relative to the configuration file. */
function parseCerts(
  factoryJson: JsonObject,
  base: string,
): FactoryCertificatePaths {
  return {
    certificate: resolvedPath(
      base,
      nonEmptyString(
        factoryJson,
        "certificate",
        "certs.factory.certificate",
      ),
    ),
    privateKey: resolvedPath(
      base,
      nonEmptyString(
        factoryJson,
        "privateKey",
        "certs.factory.privateKey",
      ),
    ),
    ca: resolvedPath(
      base,
      nonEmptyString(factoryJson, "ca", "certs.factory.ca"),
    ),
  };
}

/** Parses the optional provisioning section with per-file path defaults. */
function parseProvisioning(
  provisioningJson: JsonObject | undefined,
  base: string,
): ProvisioningConfiguration {
  return {
    provisioningTemplate: provisioningTemplate(provisioningJson),
    claimCertPath: provisioningPath(provisioningJson, "claimCertPath", base),
    claimKeyPath: provisioningPath(provisioningJson, "claimKeyPath", base),
    rootCAPath: provisioningPath(provisioningJson, "rootCAPath", base),
    deviceCertsDir: provisioningPath(provisioningJson, "deviceCertsDir", base),
  };
}

/** Parses optional snapshot storage; an absent statePath disables persistence. */
function parsePersistence(
  persistenceJson: JsonObject | undefined,
  base: string,
): PersistenceConfiguration | undefined {
  const statePath = optionalNonEmptyString(
    persistenceJson,
    "statePath",
    "persistence.statePath",
  );
  if (statePath === undefined) {
    return undefined;
  }
  return { statePath: resolvedPath(base, statePath) };
}

/** Loads and validates the file independently of the process working directory. */
export function loadConfiguration(
  configurationPath: string,
): Readonly<ApplicationConfiguration> {
  const filePath = resolve(configurationPath);
  let content: string;
  try {
    content = readFileSync(filePath, "utf8");
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ConfigurationError(
      `Cannot read configuration "${filePath}": ${detail}`,
    );
  }

  let json: unknown;
  try {
    json = JSON.parse(content) as unknown;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ConfigurationError(
      `Invalid JSON in configuration "${filePath}": ${detail}`,
    );
  }

  const root = asObject(json, "root");
  const machineJson = asObject(root.machine, "machine");
  const recipeJson = asObject(root.espressoRecipe, "espressoRecipe");
  const simulationJson = asObject(root.simulation, "simulation");
  const certsJson = asObject(root.certs, "certs");
  const factoryJson = asObject(certsJson.factory, "certs.factory");
  const provisioningJson = optionalObject(root.provisioning, "provisioning");
  const telemetryJson = optionalObject(root.telemetry, "telemetry");
  const persistenceJson = optionalObject(root.persistence, "persistence");

  const machine = parseMachine(machineJson, recipeJson);
  const base = dirname(filePath);
  const telemetry = parseTelemetry(telemetryJson);
  const deviceId = nonEmptyString(root, "deviceId", "deviceId");
  const telemetryIntervalMs = timerInterval(
    root,
    "telemetryIntervalMs",
    "telemetryIntervalMs",
  );
  const tickMs = timerInterval(simulationJson, "tickMs", "simulation.tickMs");
  const certs = parseCerts(factoryJson, base);
  const provisioning = parseProvisioning(provisioningJson, base);
  const persistence = parsePersistence(persistenceJson, base);

  return Object.freeze({
    filePath,
    deviceId,
    telemetryIntervalMs,
    telemetry: Object.freeze(telemetry),
    machine: Object.freeze({
      ...machine,
      recipe: Object.freeze({ ...machine.recipe }),
    }),
    simulation: Object.freeze({ tickMs }),
    certs: Object.freeze({ factory: Object.freeze(certs) }),
    provisioning: Object.freeze(provisioning),
    persistence: persistence === undefined ? undefined : Object.freeze(persistence),
  });
}

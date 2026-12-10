import { readFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";

import type { MachineConfiguration } from "../domain/coffee-machine";

export const MAX_TIMER_INTERVAL_MS = 2_147_483_647;

export interface FactoryCertificatePaths {
  readonly certificate: string;
  readonly privateKey: string;
  readonly ca: string;
}

/** Complete validated configuration with absolute paths. */
export interface ApplicationConfiguration {
  readonly filePath: string;
  readonly deviceId: string;
  readonly telemetryIntervalMs: number;
  readonly machine: MachineConfiguration;
  readonly simulation: {
    readonly tickMs: number;
  };
  readonly certs: {
    readonly factory: FactoryCertificatePaths;
  };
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
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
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
  if (!Number.isInteger(value) || value > MAX_TIMER_INTERVAL_MS) {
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

function resolvedPath(base: string, path: string): string {
  return isAbsolute(path) ? resolve(path) : resolve(base, path);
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
  };

  if (machine.targetTemperatureC <= machine.ambientTemperatureC) {
    throw new ConfigurationError(
      `Invalid configuration: field "machine.targetTemperatureC" (${machine.targetTemperatureC}) must be greater than "machine.ambientTemperatureC" (${machine.ambientTemperatureC}).`,
    );
  }
  if (machine.initialWaterMl > machine.waterCapacityMl) {
    throw new ConfigurationError(
      `Invalid configuration: field "machine.initialWaterMl" (${machine.initialWaterMl}) cannot exceed "machine.waterCapacityMl" (${machine.waterCapacityMl}).`,
    );
  }
  if (machine.initialCoffeeG > machine.coffeeCapacityG) {
    throw new ConfigurationError(
      `Invalid configuration: field "machine.initialCoffeeG" (${machine.initialCoffeeG}) cannot exceed "machine.coffeeCapacityG" (${machine.coffeeCapacityG}).`,
    );
  }
  if (machine.recipe.waterMl > machine.waterCapacityMl) {
    throw new ConfigurationError(
      `Invalid configuration: field "espressoRecipe.waterMl" (${machine.recipe.waterMl}) cannot exceed "machine.waterCapacityMl" (${machine.waterCapacityMl}).`,
    );
  }
  if (machine.recipe.coffeeG > machine.coffeeCapacityG) {
    throw new ConfigurationError(
      `Invalid configuration: field "espressoRecipe.coffeeG" (${machine.recipe.coffeeG}) cannot exceed "machine.coffeeCapacityG" (${machine.coffeeCapacityG}).`,
    );
  }

  const base = dirname(filePath);
  return Object.freeze({
    filePath,
    deviceId: nonEmptyString(root, "deviceId", "deviceId"),
    telemetryIntervalMs: timerInterval(
      root,
      "telemetryIntervalMs",
      "telemetryIntervalMs",
    ),
    machine: Object.freeze({
      ...machine,
      recipe: Object.freeze({ ...machine.recipe }),
    }),
    simulation: Object.freeze({
      tickMs: timerInterval(simulationJson, "tickMs", "simulation.tickMs"),
    }),
    certs: Object.freeze({
      factory: Object.freeze({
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
      }),
    }),
  });
}

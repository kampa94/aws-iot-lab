import { resolve } from "node:path";

import type { Command } from "commander";

import { CoffeeService } from "./application/coffee-service";
import type { CertificateMetadata } from "./certificates/factory-certificate";
import { loadFactoryCertificate } from "./certificates/factory-certificate";
import { createProgram, VERSION } from "./cli/program";
import type { ApplicationConfiguration } from "./config/configuration";
import { loadConfiguration } from "./config/configuration";
import { CoffeeMachine } from "./domain/coffee-machine";
import type { Clock } from "./clock";
import { SystemClock } from "./clock";
import { ConsoleTelemetryPublisher } from "./telemetry/console-publisher";

export interface CompositionDependencies {
  readonly clock?: Clock;
  readonly writeOut?: (text: string) => void;
  readonly writeErr?: (text: string) => void;
}

export interface ComposedApplication {
  readonly configuration: Readonly<ApplicationConfiguration>;
  readonly certificate: Readonly<CertificateMetadata>;
  readonly service: CoffeeService;
  readonly createProgram: () => Command;
}

export function defaultConfigurationPath(): string {
  return resolve(__dirname, "../../config.json");
}

/** Single composition root for domain, adapters, and the CLI factory. */
export function composeApplication(
  configurationPath: string,
  dependencies: CompositionDependencies = {},
): ComposedApplication {
  const configuration = loadConfiguration(configurationPath);
  const clock = dependencies.clock ?? new SystemClock();
  const writeOut =
    dependencies.writeOut ??
    ((text: string) => {
      process.stdout.write(text);
    });
  const writeErr =
    dependencies.writeErr ??
    ((text: string) => {
      process.stderr.write(text);
    });

  const certificate = loadFactoryCertificate(
    configuration.certs.factory,
    clock,
  );
  const machine = new CoffeeMachine(configuration.machine);
  const publisher = new ConsoleTelemetryPublisher(writeOut);
  const service = new CoffeeService(
    machine,
    configuration.deviceId,
    publisher,
    clock,
  );

  return {
    configuration,
    certificate,
    service,
    createProgram: () =>
      createProgram(service, {
        version: VERSION,
        writeOut,
        writeErr,
      }),
  };
}

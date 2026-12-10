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
import type { TelemetryPublisher } from "./telemetry/telemetry";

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
  /** Releases telemetry resources; console mode has nothing to release. */
  readonly close: () => Promise<void>;
}

/** Publisher that may own a background connection (cloud mode only). */
interface TelemetryPublisherWithClose extends TelemetryPublisher {
  close?(): Promise<void>;
}

type AwsIotPublisherModule = typeof import("./telemetry/aws-iot-publisher");

/** Loads the SDK-backed adapter lazily: console mode never touches it. */
function loadAwsIotPublisher(): AwsIotPublisherModule {
  return require("./telemetry/aws-iot-publisher") as AwsIotPublisherModule;
}

/** Selects the telemetry adapter from `telemetry.mode`; console is default. */
function createTelemetryPublisher(
  configuration: Readonly<ApplicationConfiguration>,
  writeOut: (text: string) => void,
  writeErr: (text: string) => void,
): TelemetryPublisherWithClose {
  if (configuration.telemetry.mode === "aws") {
    const { AwsIotTelemetryPublisher } = loadAwsIotPublisher();
    return new AwsIotTelemetryPublisher({
      endpoint: configuration.telemetry.endpoint,
      clientId: configuration.deviceId,
      certificatePath: configuration.certs.aws.certificate,
      privateKeyPath: configuration.certs.aws.privateKey,
      caPath: configuration.certs.aws.ca,
      topicTemplate: configuration.telemetry.topic,
      writeErr,
    });
  }
  return new ConsoleTelemetryPublisher(writeOut);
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
  const publisher = createTelemetryPublisher(configuration, writeOut, writeErr);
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
    close: async () => {
      await publisher.close?.();
    },
  };
}

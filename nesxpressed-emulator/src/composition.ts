import { resolve } from "node:path";

import type { Command } from "commander";

import { CoffeeService } from "./application/coffee-service";
import type { CertificateMetadata } from "./certificates/factory-certificate";
import { loadFactoryCertificate } from "./certificates/factory-certificate";
import type { ProvisionHandler } from "./cli/program";
import { createProgram, VERSION } from "./cli/program";
import type { ApplicationConfiguration } from "./config/configuration";
import {
  AWS_IOT_ENDPOINT_VARIABLE,
  loadConfiguration,
} from "./config/configuration";
import {
  deviceCertificatePath,
  devicePrivateKeyPath,
} from "./provisioning/device-certificates";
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
type FleetProvisioningModule = typeof import("./provisioning/fleet-provisioning");

/** Loads the SDK-backed adapters lazily: console mode never touches them. */
function loadAwsIotPublisher(): AwsIotPublisherModule {
  return require("./telemetry/aws-iot-publisher") as AwsIotPublisherModule;
}

function loadFleetProvisioning(): FleetProvisioningModule {
  return require("./provisioning/fleet-provisioning") as FleetProvisioningModule;
}

/** The provisioning exchange needs the endpoint even in `console` mode. */
function provisioningEndpoint(
  configuration: Readonly<ApplicationConfiguration>,
): string {
  if (configuration.telemetry.mode === "aws") {
    return configuration.telemetry.endpoint;
  }
  const fromEnvironment = process.env[AWS_IOT_ENDPOINT_VARIABLE]?.trim();
  if (fromEnvironment !== undefined && fromEnvironment.length > 0) {
    return fromEnvironment;
  }
  throw new Error(
    "Provision requires the AWS IoT endpoint: set telemetry.endpoint " +
      '(telemetry.mode "aws") or the AWS_IOT_ENDPOINT environment variable.',
  );
}

function createProvisionHandler(
  configuration: Readonly<ApplicationConfiguration>,
  writeOut: (text: string) => void,
): ProvisionHandler {
  return async (options) => {
    const { provisionFleetDevice } = loadFleetProvisioning();
    const provisioned = await provisionFleetDevice({
      endpoint: provisioningEndpoint(configuration),
      templateName: configuration.provisioning.provisioningTemplate,
      deviceId: options.deviceId,
      claimCertificatePath: configuration.provisioning.claimCertPath,
      claimPrivateKeyPath: configuration.provisioning.claimKeyPath,
      rootCAPath: configuration.provisioning.rootCAPath,
      deviceCertsDir: configuration.provisioning.deviceCertsDir,
    });
    writeOut(`Thing registered: ${provisioned.thingName}\n`);
    writeOut(`Certificate saved: ${provisioned.certificatePath}\n`);
    writeOut(`Private key saved: ${provisioned.privateKeyPath}\n`);
  };
}

/** Selects the telemetry adapter from `telemetry.mode`; console is default. */
function createTelemetryPublisher(
  configuration: Readonly<ApplicationConfiguration>,
  writeOut: (text: string) => void,
  writeErr: (text: string) => void,
): TelemetryPublisherWithClose {
  if (configuration.telemetry.mode === "aws") {
    const { AwsIotTelemetryPublisher } = loadAwsIotPublisher();
    // The certificate is verified by the publisher at connect time, not here:
    // every command that does not start AWS telemetry must keep working.
    return new AwsIotTelemetryPublisher({
      endpoint: configuration.telemetry.endpoint,
      clientId: configuration.deviceId,
      certificatePath: deviceCertificatePath(
        configuration.provisioning.deviceCertsDir,
        configuration.deviceId,
      ),
      privateKeyPath: devicePrivateKeyPath(
        configuration.provisioning.deviceCertsDir,
        configuration.deviceId,
      ),
      caPath: configuration.provisioning.rootCAPath,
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
  const service = new CoffeeService(machine, publisher, clock);

  return {
    configuration,
    certificate,
    service,
    createProgram: () =>
      createProgram(service, {
        version: VERSION,
        provision: createProvisionHandler(configuration, writeOut),
        writeOut,
        writeErr,
      }),
    close: async () => {
      await publisher.close?.();
    },
  };
}

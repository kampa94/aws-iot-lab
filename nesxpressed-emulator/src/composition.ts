import { resolve } from "node:path";

import { CoffeeService } from "./application/coffee-service";
import { loadFactoryCertificate } from "./certificates/factory-certificate";
import type { Command } from "commander";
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
import { defaultWriteErr, defaultWriteOut } from "./lib/io";
import { MachineStateStore } from "./persistence/machine-state-store";
import { AwsIotDeviceShadow } from "./shadow/device-shadow";
import { ConsoleTelemetryPublisher } from "./telemetry/console-publisher";
import type { TelemetryPublisher } from "./telemetry/telemetry";
import type { mqtt } from "aws-iot-device-sdk-v2";

export interface CompositionDependencies {
  readonly clock?: Clock;
  readonly writeOut?: (text: string) => void;
  readonly writeErr?: (text: string) => void;
}

export interface ComposedApplication {
  readonly configuration: Readonly<ApplicationConfiguration>;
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
type AwsIotShadowModule = typeof import("./shadow/aws-shadow-client");
type FleetProvisioningModule = typeof import("./provisioning/fleet-provisioning");

/** Loads the SDK-backed adapters lazily: console mode never touches them. */
function loadAwsIotPublisher(): AwsIotPublisherModule {
  return require("./telemetry/aws-iot-publisher") as AwsIotPublisherModule;
}

function loadAwsIotShadow(): AwsIotShadowModule {
  return require("./shadow/aws-shadow-client") as AwsIotShadowModule;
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
  onConnected?: (connection: mqtt.MqttClientConnection) => void | Promise<void>,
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
      ...(onConnected === undefined ? {} : { onConnected }),
    });
  }
  return new ConsoleTelemetryPublisher(writeOut);
}

/** Creates the device shadow only in `aws` mode; console has no twin. */
function createDeviceShadow(
  configuration: Readonly<ApplicationConfiguration>,
  service: CoffeeService,
  clock: Clock,
  writeErr: (text: string) => void,
): AwsIotDeviceShadow | undefined {
  if (configuration.telemetry.mode !== "aws") {
    return undefined;
  }
  const { createShadowClientPort } = loadAwsIotShadow();
  return new AwsIotDeviceShadow({
    thingName: configuration.deviceId,
    service,
    clock,
    writeErr,
    createClientPort: createShadowClientPort,
  });
}

/** Environment variable used when no `--config` option or injected path is set. */
export const NESXPRESSED_CONFIG_VARIABLE = "NESXPRESSED_CONFIG";

export function defaultConfigurationPath(): string {
  return resolve(__dirname, "../../config.json");
}

/** Resolves the explicit CLI path, then the environment, then the default. */
export function resolveConfigurationPath(cliPath?: string): string {
  const explicit = cliPath?.trim();
  if (explicit !== undefined && explicit.length > 0) {
    return explicit;
  }
  const fromEnvironment = process.env[NESXPRESSED_CONFIG_VARIABLE]?.trim();
  if (fromEnvironment !== undefined && fromEnvironment.length > 0) {
    return fromEnvironment;
  }
  return defaultConfigurationPath();
}

/** Single composition root for domain, adapters, and the CLI factory. */
export function composeApplication(
  configurationPath: string,
  dependencies: CompositionDependencies = {},
): ComposedApplication {
  const configuration = loadConfiguration(configurationPath);
  const clock = dependencies.clock ?? new SystemClock();
  const writeOut = dependencies.writeOut ?? defaultWriteOut;
  const writeErr = dependencies.writeErr ?? defaultWriteErr;

  loadFactoryCertificate(configuration.certs.factory, clock);
  const stateStore = configuration.persistence === undefined
    ? undefined
    : new MachineStateStore(configuration.persistence.statePath, writeErr);
  const machine = new CoffeeMachine(configuration.machine);
  stateStore?.restore(machine);
  // The shadow attaches on the telemetry connection: the closure reads the
  // variable after the synchronous composition below, never before connect.
  let shadow: AwsIotDeviceShadow | undefined;
  const publisher = createTelemetryPublisher(
    configuration,
    writeOut,
    writeErr,
    (connection) => shadow?.attach(connection),
  );
  const service = new CoffeeService(machine, publisher, clock);
  if (stateStore !== undefined) {
    service.addStateListener(() => {
      stateStore.save(service.snapshot());
    });
  }
  shadow = createDeviceShadow(configuration, service, clock, writeErr);

  return {
    configuration,
    service,
    createProgram: () =>
      createProgram(service, {
        version: VERSION,
        provision: createProvisionHandler(configuration, writeOut),
        writeOut,
        writeErr,
      }),
    close: async () => {
      shadow?.close();
      await publisher.close?.();
    },
  };
}

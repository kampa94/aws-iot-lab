import { iot, mqtt } from "aws-iot-device-sdk-v2";

import { missingDeviceCertificateMessage } from "../provisioning/device-certificates";
import type { Telemetry, TelemetryPublisher } from "./telemetry";

const AWS_IOT_PORT = 8883;

/** Minimal MQTT surface used by the adapter; tests inject a fake. */
export interface MqttConnectionPort {
  connect(): Promise<void>;
  publish(topic: string, payload: string): Promise<void>;
  disconnect(): Promise<void>;
  onConnectionLost(listener: () => void): void;
  onReconnected(listener: () => void): void;
  /** Raw connection for co-located services (device shadow); fakes omit it. */
  readonly mqttConnection?: mqtt.MqttClientConnection;
}

export interface AwsIotPublisherOptions {
  readonly endpoint: string;
  readonly clientId: string;
  readonly certificatePath: string;
  readonly privateKeyPath: string;
  readonly caPath: string;
  readonly topicTemplate: string;
  readonly writeErr?: (text: string) => void;
  /** Notified with the raw connection once telemetry is connected. */
  readonly onConnected?: (
    connection: mqtt.MqttClientConnection,
  ) => void | Promise<void>;
}

export type MqttConnectionFactory = (
  options: AwsIotPublisherOptions,
) => MqttConnectionPort;

/** Expands the `{deviceId}` placeholder in the configured topic template. */
export function resolveTopic(template: string, deviceId: string): string {
  return template.replaceAll("{deviceId}", deviceId);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Builds the mTLS connection from the device certificate, private key and
 * Amazon Root CA. The client id is the device id, so an IoT policy can bind
 * `iot:Connect` to the thing name.
 */
function createMqttConnection(
  options: AwsIotPublisherOptions,
): MqttConnectionPort {
  const config = iot.AwsIotMqttConnectionConfigBuilder.new_mtls_builder_from_path(
    options.certificatePath,
    options.privateKeyPath,
  )
    .with_endpoint(options.endpoint)
    .with_port(AWS_IOT_PORT)
    .with_client_id(options.clientId)
    .with_certificate_authority_from_path(undefined, options.caPath)
    .build();
  const connection = new mqtt.MqttClient().new_connection(config);

  return {
    connect: async () => {
      await connection.connect();
    },
    publish: async (topic, payload) => {
      await connection.publish(topic, payload, mqtt.QoS.AtMostOnce);
    },
    disconnect: () => connection.disconnect(),
    onConnectionLost: (listener) => {
      connection.on("interrupt", () => {
        listener();
      });
    },
    onReconnected: (listener) => {
      connection.on("resume", () => {
        listener();
      });
    },
    mqttConnection: connection,
  };
}

/**
 * Adapter that publishes telemetry to AWS IoT Core over MQTT with QoS 0.
 * Delivery is fire-and-forget: no buffering, no retry, no queue.
 *
 * The device certificate is checked and the MQTT connection is created only in
 * `start`, so a missing certificate never breaks composition or a command that
 * does not need AWS telemetry: it only produces a warning with the provisioning
 * hint.
 */
export class AwsIotTelemetryPublisher implements TelemetryPublisher {
  private readonly options: AwsIotPublisherOptions;
  private readonly factory: MqttConnectionFactory;
  private readonly clientId: string;
  private readonly topicTemplate: string;
  private readonly writeErr: (text: string) => void;
  private connection: MqttConnectionPort | undefined;
  private readonly pending = new Set<Promise<void>>();
  private connected = false;
  private closing = false;

  public constructor(
    options: AwsIotPublisherOptions,
    factory: MqttConnectionFactory = createMqttConnection,
  ) {
    this.options = options;
    this.factory = factory;
    this.clientId = options.clientId;
    this.topicTemplate = options.topicTemplate;
    this.writeErr =
      options.writeErr ??
      ((text: string) => {
        process.stderr.write(text);
      });
    // The constructor never waits for the network: startup stays in background.
    void this.start();
  }

  public publish(telemetry: Readonly<Telemetry>): void {
    const connection = this.connection;
    if (!this.connected || connection === undefined) {
      this.warn("not connected to AWS IoT Core; telemetry dropped.");
      return;
    }

    const topic = resolveTopic(this.topicTemplate, this.clientId);
    try {
      const operation = connection.publish(
        topic,
        JSON.stringify(telemetry),
      );
      this.pending.add(operation);
      void operation
        .catch((error: unknown) => {
          this.warn(`publish failed: ${describe(error)}; telemetry dropped.`);
        })
        .finally(() => {
          this.pending.delete(operation);
        });
    } catch (error) {
      this.warn(`publish failed: ${describe(error)}; telemetry dropped.`);
    }
  }

  /** Waits for in-flight QoS 0 sends, then closes the MQTT connection. */
  public async close(): Promise<void> {
    // Set synchronously: a connect resolving after this point must not
    // attach the device shadow to a connection that is going away.
    this.closing = true;
    await Promise.allSettled([...this.pending]);
    const connection = this.connection;
    if (connection === undefined) {
      return;
    }
    const wasConnected = this.connected;
    try {
      await connection.disconnect();
    } catch (error) {
      // Closing before the first successful connect is expected to fail.
      if (wasConnected) {
        this.warn(`disconnect failed: ${describe(error)}.`);
      }
    }
  }

  /** Validates the per-device certificate, then connects in the background. */
  private async start(): Promise<void> {
    const missing = missingDeviceCertificateMessage(
      this.options.clientId,
      this.options.certificatePath,
      this.options.privateKeyPath,
    );
    if (missing !== undefined) {
      this.warn(missing);
      return;
    }

    let connection: MqttConnectionPort;
    try {
      connection = this.factory(this.options);
    } catch (error) {
      this.warn(
        `connection failed: ${describe(error)}; telemetry will be dropped.`,
      );
      return;
    }
    this.connection = connection;
    connection.onConnectionLost(() => {
      this.connected = false;
    });
    connection.onReconnected(() => {
      this.connected = true;
    });

    try {
      await connection.connect();
      if (this.closing) {
        // `close()` ran while the connection was still being established:
        // do not attach co-located services to a dying connection.
        return;
      }
      this.connected = true;
      const rawConnection = connection.mqttConnection;
      if (rawConnection !== undefined && this.options.onConnected !== undefined) {
        try {
          await this.options.onConnected(rawConnection);
        } catch (error) {
          this.warn(
            `connected service failed: ${describe(error)}; telemetry continues.`,
          );
        }
      }
    } catch (error) {
      this.warn(
        `connection failed: ${describe(error)}; telemetry will be dropped.`,
      );
    }
  }

  private warn(message: string): void {
    this.writeErr(`nesxpressed: aws iot: ${message}\n`);
  }
}

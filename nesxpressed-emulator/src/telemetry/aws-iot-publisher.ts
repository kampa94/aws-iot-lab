import { iot, mqtt } from "aws-iot-device-sdk-v2";

import type { Telemetry, TelemetryPublisher } from "./telemetry";

const AWS_IOT_PORT = 8883;

/** Minimal MQTT surface used by the adapter; tests inject a fake. */
export interface MqttConnectionPort {
  connect(): Promise<void>;
  publish(topic: string, payload: string): Promise<void>;
  disconnect(): Promise<void>;
  onConnectionLost(listener: () => void): void;
  onReconnected(listener: () => void): void;
}

export interface AwsIotPublisherOptions {
  readonly endpoint: string;
  readonly clientId: string;
  readonly certificatePath: string;
  readonly privateKeyPath: string;
  readonly caPath: string;
  readonly topicTemplate: string;
  readonly writeErr?: (text: string) => void;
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
  };
}

/**
 * Adapter that publishes telemetry to AWS IoT Core over MQTT with QoS 0.
 * Delivery is fire-and-forget: no buffering, no retry, no queue.
 */
export class AwsIotTelemetryPublisher implements TelemetryPublisher {
  private readonly clientId: string;
  private readonly topicTemplate: string;
  private readonly writeErr: (text: string) => void;
  private readonly connection: MqttConnectionPort;
  private readonly pending = new Set<Promise<void>>();
  private connected = false;

  public constructor(
    options: AwsIotPublisherOptions,
    factory: MqttConnectionFactory = createMqttConnection,
  ) {
    this.clientId = options.clientId;
    this.topicTemplate = options.topicTemplate;
    this.writeErr =
      options.writeErr ??
      ((text: string) => {
        process.stderr.write(text);
      });
    this.connection = factory(options);
    this.connection.onConnectionLost(() => {
      this.connected = false;
    });
    this.connection.onReconnected(() => {
      this.connected = true;
    });
    // The constructor never waits for the network: startup stays in background.
    void this.start();
  }

  public publish(telemetry: Readonly<Telemetry>): void {
    if (!this.connected) {
      this.warn("not connected to AWS IoT Core; telemetry dropped.");
      return;
    }

    const topic = resolveTopic(this.topicTemplate, this.clientId);
    try {
      const operation = this.connection.publish(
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
    await Promise.allSettled([...this.pending]);
    const wasConnected = this.connected;
    try {
      await this.connection.disconnect();
    } catch (error) {
      // Closing before the first successful connect is expected to fail.
      if (wasConnected) {
        this.warn(`disconnect failed: ${describe(error)}.`);
      }
    }
  }

  private async start(): Promise<void> {
    try {
      await this.connection.connect();
      this.connected = true;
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

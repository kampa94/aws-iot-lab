import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { MqttConnectionPort } from "../src/telemetry/aws-iot-publisher";
import {
  AwsIotTelemetryPublisher,
  resolveTopic,
} from "../src/telemetry/aws-iot-publisher";
import type { Telemetry } from "../src/telemetry/telemetry";

/**
 * The publisher refuses to connect without a device certificate, so every
 * test that expects a connection uses these real, throwaway PEM files.
 */
const certificateDirectory = mkdtempSync(
  join("/tmp/opencode", "nesxpressed-publisher-"),
);
const certificatePath = join(certificateDirectory, "cert.pem");
const privateKeyPath = join(certificateDirectory, "private.key.pem");
writeFileSync(certificatePath, "-----BEGIN CERTIFICATE-----\n", "utf8");
writeFileSync(privateKeyPath, "-----BEGIN PRIVATE KEY-----\n", "utf8");

class FakeConnection implements MqttConnectionPort {
  public readonly published: Array<{ topic: string; payload: string }> = [];
  public disconnects = 0;
  public connectGate: Promise<void> = Promise.resolve();
  public publishGate: Promise<void> = Promise.resolve();
  public connectFailure: Error | undefined;
  public publishFailure: Error | undefined;
  public synchronousFailure: Error | undefined;

  private readonly lostListeners: Array<() => void> = [];
  private readonly resumedListeners: Array<() => void> = [];

  public async connect(): Promise<void> {
    await this.connectGate;
    if (this.connectFailure !== undefined) {
      throw this.connectFailure;
    }
  }

  public publish(topic: string, payload: string): Promise<void> {
    if (this.synchronousFailure !== undefined) {
      throw this.synchronousFailure;
    }
    return this.publishGate.then(() => {
      if (this.publishFailure !== undefined) {
        throw this.publishFailure;
      }
      this.published.push({ topic, payload });
    });
  }

  public async disconnect(): Promise<void> {
    this.disconnects += 1;
  }

  public onConnectionLost(listener: () => void): void {
    this.lostListeners.push(listener);
  }

  public onReconnected(listener: () => void): void {
    this.resumedListeners.push(listener);
  }

  public loseConnection(): void {
    for (const listener of this.lostListeners) {
      listener();
    }
  }

  public resumeConnection(): void {
    for (const listener of this.resumedListeners) {
      listener();
    }
  }
}

function telemetry(): Readonly<Telemetry> {
  return Object.freeze({
    timestamp: "2027-01-01T00:00:00.000Z",
    event: "status" as const,
    state: "ready" as const,
    waterMl: 700,
    coffeeG: 150,
    temperatureC: 93,
    espressosBrewed: 2,
    boilerOnMs: 3600_000,
    waterPumpedMlTotal: 60,
    brewsSinceDescale: 2,
    warnings: [],
  });
}

function createPublisher(
  connection: FakeConnection,
  writeErr: (text: string) => void,
): AwsIotTelemetryPublisher {
  return new AwsIotTelemetryPublisher(
    {
      endpoint: "example.iot.eu-west-1.amazonaws.com",
      clientId: "dev-1",
      certificatePath,
      privateKeyPath,
      caPath: "/tmp/opencode/AmazonRootCA1.pem",
      topicTemplate: "devices/{deviceId}/telemetry",
      writeErr,
    },
    () => connection,
  );
}

function settle(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

test("resolveTopic expands every deviceId placeholder", () => {
  assert.equal(
    resolveTopic("devices/{deviceId}/telemetry", "dev-1"),
    "devices/dev-1/telemetry",
  );
  assert.equal(
    resolveTopic("{deviceId}/{deviceId}", "dev-1"),
    "dev-1/dev-1",
  );
  assert.equal(resolveTopic("static/topic", "dev-1"), "static/topic");
});

test("never connects and prints the provisioning hint when the certificate is missing", async () => {
  let stderr = "";
  let factories = 0;
  const publisher = new AwsIotTelemetryPublisher(
    {
      endpoint: "example.iot.eu-west-1.amazonaws.com",
      clientId: "dev-1",
      certificatePath: join(certificateDirectory, "missing-cert.pem"),
      privateKeyPath: join(certificateDirectory, "missing-key.pem"),
      caPath: "/tmp/opencode/AmazonRootCA1.pem",
      topicTemplate: "devices/{deviceId}/telemetry",
      writeErr: (text) => {
        stderr += text;
      },
    },
    () => {
      factories += 1;
      return new FakeConnection();
    },
  );
  await settle();

  assert.equal(factories, 0);
  assert.match(stderr, /Device certificate for "dev-1" not found/);
  assert.match(stderr, /npm start -- provision --device-id dev-1/);

  publisher.publish(telemetry());
  await settle();

  assert.match(stderr, /not connected to AWS IoT Core/);
  await publisher.close();
});

test("drops telemetry before the background connection is ready", async () => {
  let stderr = "";
  const connection = new FakeConnection();
  connection.connectGate = new Promise<void>(() => {});
  const publisher = createPublisher(connection, (text) => {
    stderr += text;
  });

  publisher.publish(telemetry());
  await settle();

  assert.equal(connection.published.length, 0);
  assert.match(stderr, /not connected to AWS IoT Core; telemetry dropped/);
});

test("logs a connection failure and keeps publishing as a no-op", async () => {
  let stderr = "";
  const connection = new FakeConnection();
  connection.connectFailure = new Error("connection refused");
  const publisher = createPublisher(connection, (text) => {
    stderr += text;
  });
  await settle();

  publisher.publish(telemetry());
  await settle();

  assert.match(stderr, /connection failed: connection refused/);
  assert.match(stderr, /not connected to AWS IoT Core/);
  assert.equal(connection.published.length, 0);
});

test("publishes the JSON payload on the interpolated topic", async () => {
  const connection = new FakeConnection();
  const publisher = createPublisher(connection, () => {});
  await settle();

  publisher.publish(telemetry());
  await settle();

  assert.deepEqual(connection.published, [
    {
      topic: "devices/dev-1/telemetry",
      payload: JSON.stringify(telemetry()),
    },
  ]);
});

test("publish never throws and logs rejected sends", async () => {
  let stderr = "";
  const connection = new FakeConnection();
  const publisher = createPublisher(connection, (text) => {
    stderr += text;
  });
  await settle();
  connection.publishFailure = new Error("network gone");

  assert.doesNotThrow(() => {
    publisher.publish(telemetry());
  });
  await settle();

  assert.match(stderr, /publish failed: network gone; telemetry dropped/);
  assert.equal(connection.published.length, 0);
});

test("publish never throws when the adapter throws synchronously", async () => {
  let stderr = "";
  const connection = new FakeConnection();
  const publisher = createPublisher(connection, (text) => {
    stderr += text;
  });
  await settle();
  connection.synchronousFailure = new Error("closed");

  assert.doesNotThrow(() => {
    publisher.publish(telemetry());
  });

  assert.match(stderr, /publish failed: closed; telemetry dropped/);
});

test("drops while disconnected and resumes after reconnection", async () => {
  let stderr = "";
  const connection = new FakeConnection();
  const publisher = createPublisher(connection, (text) => {
    stderr += text;
  });
  await settle();

  connection.loseConnection();
  publisher.publish(telemetry());
  await settle();
  assert.equal(connection.published.length, 0);
  assert.match(stderr, /telemetry dropped/);

  connection.resumeConnection();
  publisher.publish(telemetry());
  await settle();
  assert.equal(connection.published.length, 1);
});

test("close waits for in-flight sends and disconnects once", async () => {
  const connection = new FakeConnection();
  const publisher = createPublisher(connection, () => {});
  await settle();

  let release: () => void = () => {};
  connection.publishGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  publisher.publish(telemetry());

  const closing = publisher.close();
  await settle();
  assert.equal(connection.disconnects, 0);

  release();
  await closing;

  assert.equal(connection.disconnects, 1);
  assert.equal(connection.published.length, 1);
});

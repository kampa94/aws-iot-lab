/**
 * Fleet provisioning by claim certificate over the SDK `iotidentity` service.
 *
 * The claim certificate is not attached to any thing, so the first MQTT
 * connection uses a random client id. `CreateKeysAndCertificate` exchanges the
 * claim for a unique certificate, then `RegisterThing` creates the thing from
 * the configured provisioning template. The resulting PEM files are saved under
 * the per-device certificate directory and used by telemetry afterwards.
 */

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { iotidentity, mqtt } from "aws-iot-device-sdk-v2";

import { describe } from "../lib/errors";
import { createMtlsConnection } from "../lib/mqtt";
import {
  deviceCertificatePath,
  devicePrivateKeyPath,
} from "./device-certificates";

/**
 * Per-step response limit. `RegisterThing` may run provisioning hooks
 * server-side, so the limit is generous.
 */
const RESPONSE_TIMEOUT_MS = 30_000;

/**
 * QoS 1 for the provisioning exchange: the operation must observe the
 * response, unlike the fire-and-forget telemetry traffic.
 */
const PROVISIONING_QOS = mqtt.QoS.AtLeastOnce;

type CreateKeysResponse = iotidentity.model.CreateKeysAndCertificateResponse;
type ErrorResponse = iotidentity.model.ErrorResponse;
type RegisterThingResponse = iotidentity.model.RegisterThingResponse;

export interface FleetProvisioningOptions {
  readonly endpoint: string;
  readonly templateName: string;
  readonly deviceId: string;
  readonly claimCertificatePath: string;
  readonly claimPrivateKeyPath: string;
  readonly rootCAPath: string;
  readonly deviceCertsDir: string;
}

export interface ProvisionedDevice {
  readonly thingName: string;
  readonly certificatePath: string;
  readonly privateKeyPath: string;
}

/** One-shot promise with resolve and reject captured for MQTT callbacks. */
interface PendingResponse<T> {
  readonly promise: Promise<T>;
  readonly succeed: (response: T) => void;
  readonly fail: (error: Error) => void;
}

function pendingResponse<T>(): PendingResponse<T> {
  let succeed!: (response: T) => void;
  let fail!: (error: Error) => void;
  const promise = new Promise<T>((resolve, reject) => {
    succeed = resolve;
    fail = reject;
  });
  return { promise, succeed, fail };
}

function failure(operation: string, cause: unknown): Error {
  return new Error(`${operation} failed: ${describe(cause)}.`);
}

/** Rejected responses carry status code, error code and a message. */
function rejection(
  operation: string,
  response: ErrorResponse | undefined,
  hint = "",
): Error {
  const statusCode = response?.statusCode ?? "unknown status code";
  const errorCode = response?.errorCode ?? "unknown error code";
  const message = response?.errorMessage ?? "no error message";
  return new Error(
    `${operation} rejected: status ${statusCode}, code ${errorCode}: ${message}.${hint}`,
  );
}

/**
 * The pre-provisioning Lambda gate refuses unknown or already claimed devices
 * with a generic 403 AccessDenied. The rejection protocol does not carry the
 * custom reason, so the client points at the onboard list and the hook logs.
 */
export function registerThingGateHint(
  response: ErrorResponse | undefined,
): string {
  if (response?.statusCode !== 403 && response?.errorCode !== "AccessDenied") {
    return "";
  }
  return (
    " Possibile causa: dispositivo non presente in onboard_list o già claimed (gate pre-provisioning). " +
    "Verificare con l'operatore/backend o nei log CloudWatch della Lambda nexpressed-onboard-hook."
  );
}

/** Full rejected message for `RegisterThing`, including the gate hint. */
export function registerThingRejectionMessage(
  response: ErrorResponse | undefined,
): string {
  return rejection(
    "RegisterThing",
    response,
    registerThingGateHint(response),
  ).message;
}

function requiredString(
  operation: string,
  field: string,
  value: string | undefined,
): string {
  if (value === undefined || value.trim().length === 0) {
    throw new Error(`${operation} response did not include the ${field}.`);
  }
  return value;
}

function requireFile(path: string, description: string, hint: string): void {
  if (!existsSync(path)) {
    throw new Error(`${description} not found at "${path}". ${hint}`);
  }
}

/** Writes PEM material with restrictive permissions and a trailing newline. */
function savePem(path: string, contents: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const pem = contents.endsWith("\n") ? contents : `${contents}\n`;
  writeFileSync(path, pem, { mode: 0o600 });
}

async function withTimeout<T>(
  operation: string,
  flow: () => Promise<T>,
  timeoutMs: number,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const expiry = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${operation} timed out after ${timeoutMs} ms.`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([flow(), expiry]);
  } finally {
    clearTimeout(timer);
  }
}

type AcceptedHandler<T> = (
  error?: iotidentity.IotIdentityError,
  response?: T,
) => void;

type RejectedHandler = (
  error?: iotidentity.IotIdentityError,
  response?: ErrorResponse,
) => void;

/** Subscription, publish and response handling for one identity exchange. */
interface SubscribePublishExchange<T> {
  readonly operation: string;
  readonly subscribeAccepted: (handler: AcceptedHandler<T>) => Promise<unknown>;
  readonly subscribeRejected: (handler: RejectedHandler) => Promise<unknown>;
  readonly publish: () => Promise<unknown>;
  readonly rejectionError: (response: ErrorResponse | undefined) => Error;
}

/**
 * Subscribes to accepted/rejected topics, publishes one request and waits
 * for the first response, enforcing the shared per-step timeout.
 */
async function subscribePublishAndAwait<T>(
  exchange: SubscribePublishExchange<T>,
): Promise<T> {
  const { operation } = exchange;
  const pending = pendingResponse<T>();

  const onAccepted: AcceptedHandler<T> = (error, response) => {
    if (error !== undefined) {
      pending.fail(failure(operation, error));
      return;
    }
    if (response === undefined) {
      pending.fail(
        new Error(`${operation} returned an empty accepted response.`),
      );
      return;
    }
    pending.succeed(response);
  };
  const onRejected: RejectedHandler = (error, response) => {
    if (error !== undefined) {
      pending.fail(failure(`${operation} rejection`, error));
      return;
    }
    pending.fail(exchange.rejectionError(response));
  };

  const flow = async (): Promise<T> => {
    await exchange.subscribeAccepted(onAccepted);
    await exchange.subscribeRejected(onRejected);
    await exchange.publish();
    return await pending.promise;
  };

  return await withTimeout(operation, flow, RESPONSE_TIMEOUT_MS);
}

/**
 * Subscribes to the accepted and rejected topics, then publishes the empty
 * `CreateKeysAndCertificate` request and waits for the first response.
 */
function exchangeClaimForCertificate(
  identity: iotidentity.IotIdentityClient,
): Promise<CreateKeysResponse> {
  const operation = "CreateKeysAndCertificate";
  return subscribePublishAndAwait<CreateKeysResponse>({
    operation,
    subscribeAccepted: (handler) =>
      identity.subscribeToCreateKeysAndCertificateAccepted(
        {},
        PROVISIONING_QOS,
        handler,
      ),
    subscribeRejected: (handler) =>
      identity.subscribeToCreateKeysAndCertificateRejected(
        {},
        PROVISIONING_QOS,
        handler,
      ),
    publish: () =>
      identity.publishCreateKeysAndCertificate({}, PROVISIONING_QOS),
    rejectionError: (response) => rejection(operation, response),
  });
}

/**
 * Registers the thing with `{parameters: {ThingName: deviceId}}` and waits for
 * the template response. The subscription is bound to the template name.
 */
function registerThing(
  identity: iotidentity.IotIdentityClient,
  options: Readonly<FleetProvisioningOptions>,
  certificateOwnershipToken: string,
): Promise<RegisterThingResponse> {
  const operation = "RegisterThing";
  const subscription: iotidentity.model.RegisterThingSubscriptionRequest = {
    templateName: options.templateName,
  };
  const request: iotidentity.model.RegisterThingRequest = {
    templateName: options.templateName,
    certificateOwnershipToken,
    parameters: { ThingName: options.deviceId },
  };

  return subscribePublishAndAwait<RegisterThingResponse>({
    operation,
    subscribeAccepted: (handler) =>
      identity.subscribeToRegisterThingAccepted(
        subscription,
        PROVISIONING_QOS,
        handler,
      ),
    subscribeRejected: (handler) =>
      identity.subscribeToRegisterThingRejected(
        subscription,
        PROVISIONING_QOS,
        handler,
      ),
    publish: () => identity.publishRegisterThing(request, PROVISIONING_QOS),
    rejectionError: (response) =>
      new Error(registerThingRejectionMessage(response)),
  });
}

/**
 * Aborts before any AWS call when the device was already provisioned. Without
 * this guard a second run would overwrite the local PEM files, leave the old
 * certificate ACTIVE in AWS and lose the previous private key irrecoverably.
 */
function ensureNotAlreadyProvisioned(
  options: Readonly<FleetProvisioningOptions>,
): void {
  const certificatePath = deviceCertificatePath(
    options.deviceCertsDir,
    options.deviceId,
  );
  if (!existsSync(certificatePath)) {
    return;
  }
  throw new Error(
    `Device "${options.deviceId}" is already provisioned: "${certificatePath}" already exists. ` +
      `Refusing to overwrite the device certificate and private key. ` +
      `To provision again, clean up manually first: remove the directory "${join(options.deviceCertsDir, options.deviceId)}", ` +
      `deactivate or revoke the old certificate in AWS (for example "aws iot update-certificate --certificate-id <old-certificate-id> --new-status INACTIVE") ` +
      `and delete the old thing if needed ("aws iot delete-thing --thing-name ${options.deviceId}").`,
  );
}

/**
 * Runs the full two-phase provisioning and saves the unique certificate.
 * The MQTT connection with the claim certificate is always closed.
 */
export async function provisionFleetDevice(
  options: Readonly<FleetProvisioningOptions>,
): Promise<ProvisionedDevice> {
  ensureNotAlreadyProvisioned(options);
  requireFile(
    options.claimCertificatePath,
    "Claim certificate",
    "Copy it from the Terraform output into the configured path.",
  );
  requireFile(
    options.claimPrivateKeyPath,
    "Claim private key",
    "Copy it from the Terraform output into the configured path.",
  );
  requireFile(
    options.rootCAPath,
    "Root CA",
    "Download AmazonRootCA1.pem into the configured path.",
  );

  const connection = createMtlsConnection({
    endpoint: options.endpoint,
    clientId: `claim-${randomUUID()}`,
    certificatePath: options.claimCertificatePath,
    privateKeyPath: options.claimPrivateKeyPath,
    caPath: options.rootCAPath,
  });
  const identity = new iotidentity.IotIdentityClient(connection);

  let connected = false;
  try {
    await connection.connect();
    connected = true;

    const keys = await exchangeClaimForCertificate(identity);
    const certificateId =
      keys.certificateId ?? "unknown certificate id";
    const ownershipToken = requiredString(
      "CreateKeysAndCertificate",
      "certificate ownership token",
      keys.certificateOwnershipToken,
    );
    let registered: RegisterThingResponse;
    try {
      registered = await registerThing(identity, options, ownershipToken);
    } catch (error) {
      throw new Error(
        `${describe(error)} The certificate "${certificateId}" created by CreateKeysAndCertificate stays PENDING_ACTIVATION: ` +
          `deactivate and delete it in AWS (for example "aws iot update-certificate --certificate-id ${certificateId} --new-status INACTIVE", ` +
          `then "aws iot delete-certificate --certificate-id ${certificateId}").`,
      );
    }

    const certificatePath = deviceCertificatePath(
      options.deviceCertsDir,
      options.deviceId,
    );
    const privateKeyPath = devicePrivateKeyPath(
      options.deviceCertsDir,
      options.deviceId,
    );
    savePem(
      certificatePath,
      requiredString("CreateKeysAndCertificate", "certificate PEM", keys.certificatePem),
    );
    savePem(
      privateKeyPath,
      requiredString("CreateKeysAndCertificate", "private key", keys.privateKey),
    );

    return {
      thingName: registered.thingName ?? options.deviceId,
      certificatePath,
      privateKeyPath,
    };
  } finally {
    if (connected) {
      try {
        await connection.disconnect();
      } catch {
        // The certificate is already saved; a failed disconnect is not fatal.
      }
    }
  }
}

import { existsSync } from "node:fs";
import { join } from "node:path";

/** File name of the device certificate saved by fleet provisioning. */
export const DEVICE_CERTIFICATE_FILE = "cert.pem";

/** File name of the device private key saved by fleet provisioning. */
export const DEVICE_PRIVATE_KEY_FILE = "private.key.pem";

/** Absolute or config-relative directory that holds one folder per device. */
export function deviceCertificatePath(
  deviceCertsDir: string,
  deviceId: string,
): string {
  return join(deviceCertsDir, deviceId, DEVICE_CERTIFICATE_FILE);
}

/** Private key path inside the per-device certificate directory. */
export function devicePrivateKeyPath(
  deviceCertsDir: string,
  deviceId: string,
): string {
  return join(deviceCertsDir, deviceId, DEVICE_PRIVATE_KEY_FILE);
}

/** Exact command that provisions the missing device certificate. */
export function provisioningHint(deviceId: string): string {
  return `npm start -- provision --device-id ${deviceId}`;
}

/**
 * Returns the message for a device whose certificate was never provisioned, or
 * `undefined` when both PEM files exist. Checked lazily by the AWS telemetry
 * adapter, so commands that never publish to AWS still work.
 */
export function missingDeviceCertificateMessage(
  deviceId: string,
  certificatePath: string,
  privateKeyPath: string,
): string | undefined {
  if (existsSync(certificatePath) && existsSync(privateKeyPath)) {
    return undefined;
  }
  return (
    `Device certificate for "${deviceId}" not found: looked for ` +
    `"${certificatePath}" and "${privateKeyPath}". ` +
    `Run the provisioning command first: ${provisioningHint(deviceId)}`
  );
}

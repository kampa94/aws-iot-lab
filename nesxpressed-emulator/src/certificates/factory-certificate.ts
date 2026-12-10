import {
  createPrivateKey,
  createPublicKey,
  X509Certificate,
} from "node:crypto";
import { readFileSync } from "node:fs";

import type { FactoryCertificatePaths } from "../config/configuration";
import type { Clock } from "../clock";

export type CertificateErrorCode =
  | "FILE_NOT_FOUND"
  | "READ_FAILED"
  | "INVALID_PEM"
  | "CERTIFICATE_NOT_YET_VALID"
  | "CERTIFICATE_EXPIRED"
  | "CA_NOT_YET_VALID"
  | "CA_EXPIRED"
  | "KEY_MISMATCH"
  | "INVALID_CA";

export class CertificateError extends Error {
  public readonly code: CertificateErrorCode;

  public constructor(code: CertificateErrorCode, message: string) {
    super(message);
    this.name = "CertificateError";
    this.code = code;
  }
}

/** Public metadata: the private key never leaves the adapter. */
export interface CertificateMetadata {
  readonly fingerprintSha256: string;
  readonly subject: string;
  readonly issuer: string;
  readonly validFrom: string;
  readonly validTo: string;
}

export type CertificateRole = "device" | "ca";

function readPem(path: string, label: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    const fileCode = (error as NodeJS.ErrnoException).code;
    if (fileCode === "ENOENT") {
      throw new CertificateError(
        "FILE_NOT_FOUND",
        `Missing ${label} file: "${path}".`,
      );
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new CertificateError(
      "READ_FAILED",
      `Cannot read ${label} "${path}": ${detail}`,
    );
  }
}

function parseCertificate(pem: string, label: string): X509Certificate {
  try {
    return new X509Certificate(pem);
  } catch {
    throw new CertificateError(
      "INVALID_PEM",
      `Invalid ${label}: PEM parsing failed.`,
    );
  }
}

/** Validates the time window of either the device or the CA certificate. */
export function validateCertificateValidity(
  certificate: Pick<X509Certificate, "validFrom" | "validTo">,
  currentTimeMs: number,
  role: CertificateRole,
): void {
  const validFrom = Date.parse(certificate.validFrom);
  const validTo = Date.parse(certificate.validTo);
  const label = role === "device" ? "Device" : "CA";
  if (
    !Number.isFinite(currentTimeMs) ||
    !Number.isFinite(validFrom) ||
    !Number.isFinite(validTo)
  ) {
    throw new CertificateError(
      "INVALID_PEM",
      `${label} certificate validity dates or clock time are invalid.`,
    );
  }
  if (currentTimeMs < validFrom) {
    throw new CertificateError(
      role === "device" ? "CERTIFICATE_NOT_YET_VALID" : "CA_NOT_YET_VALID",
      `${label} certificate is not yet valid: valid from ${certificate.validFrom}.`,
    );
  }
  if (currentTimeMs > validTo) {
    throw new CertificateError(
      role === "device" ? "CERTIFICATE_EXPIRED" : "CA_EXPIRED",
      `${label} certificate has expired: valid until ${certificate.validTo}.`,
    );
  }
}

/**
 * Validates fixtures, time windows, key/certificate pair, and CA signature.
 * It never generates or modifies cryptographic material.
 */
export function loadFactoryCertificate(
  paths: FactoryCertificatePaths,
  clock: Clock,
): Readonly<CertificateMetadata> {
  const certificatePem = readPem(paths.certificate, "device certificate");
  const privateKeyPem = readPem(paths.privateKey, "private key");
  const caPem = readPem(paths.ca, "CA certificate");

  const certificate = parseCertificate(certificatePem, "device certificate");
  const ca = parseCertificate(caPem, "CA certificate");

  const currentTimeMs = clock.now().getTime();
  validateCertificateValidity(certificate, currentTimeMs, "device");
  validateCertificateValidity(ca, currentTimeMs, "ca");

  let privateKey: ReturnType<typeof createPrivateKey>;
  try {
    privateKey = createPrivateKey(privateKeyPem);
  } catch {
    throw new CertificateError(
      "INVALID_PEM",
      "Invalid private key: PEM parsing failed.",
    );
  }

  const publicFromKey = createPublicKey(privateKey).export({
    format: "der",
    type: "spki",
  });
  const certificatePublic = certificate.publicKey.export({
    format: "der",
    type: "spki",
  });
  if (!publicFromKey.equals(certificatePublic)) {
    throw new CertificateError(
      "KEY_MISMATCH",
      "Private key does not match the device certificate.",
    );
  }

  if (!ca.ca || !certificate.verify(ca.publicKey)) {
    throw new CertificateError(
      "INVALID_CA",
      "Device certificate is not signed by the configured CA.",
    );
  }

  return Object.freeze({
    fingerprintSha256: certificate.fingerprint256,
    subject: certificate.subject,
    issuer: certificate.issuer,
    validFrom: new Date(Date.parse(certificate.validFrom)).toISOString(),
    validTo: new Date(Date.parse(certificate.validTo)).toISOString(),
  });
}

import assert from "node:assert/strict";
import { generateKeyPairSync, X509Certificate } from "node:crypto";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { CertificateErrorCode } from "../src/certificates/factory-certificate";
import {
  CertificateError,
  loadFactoryCertificate,
  validateCertificateValidity,
} from "../src/certificates/factory-certificate";
import type { FactoryCertificatePaths } from "../src/config/configuration";
import { FixedClock, projectFile } from "./support/helpers";

function projectPaths(): FactoryCertificatePaths {
  return {
    certificate: projectFile("certs/factory/device.crt"),
    privateKey: projectFile("certs/factory/device.key"),
    ca: projectFile("certs/factory/ca.crt"),
  };
}

function withFixture(
  verify: (paths: FactoryCertificatePaths, directory: string) => void,
): void {
  const directory = mkdtempSync(join("/tmp/opencode", "nesxpressed-cert-"));
  const paths = {
    certificate: join(directory, "device.crt"),
    privateKey: join(directory, "device.key"),
    ca: join(directory, "ca.crt"),
  };
  const originals = projectPaths();
  try {
    copyFileSync(originals.certificate, paths.certificate);
    copyFileSync(originals.privateKey, paths.privateKey);
    copyFileSync(originals.ca, paths.ca);
    verify(paths, directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function certificateError(code: CertificateErrorCode, message?: RegExp) {
  return (error: unknown): boolean => {
    assert.ok(error instanceof CertificateError);
    assert.equal(error.code, code);
    assert.ok(error.message.length > 0);
    if (message !== undefined) {
      assert.match(error.message, message);
    }
    assert.doesNotMatch(error.message, /PRIVATE KEY/);
    return true;
  };
}

test("loads a valid fixture and returns only safe metadata", () => {
  const metadata = loadFactoryCertificate(projectPaths(), new FixedClock());

  assert.match(metadata.fingerprintSha256, /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  assert.match(metadata.subject, /nesxpressed-factory-demo/);
  assert.match(metadata.issuer, /nExpressed Demo Factory CA/);
  assert.equal(metadata.validFrom, "2026-12-10T12:03:02.000Z");
  assert.ok(Object.isFrozen(metadata));
  assert.doesNotMatch(JSON.stringify(metadata), /PRIVATE KEY/);
  assert.equal("deviceId" in metadata, false);
});

test("two loads produce the same fingerprint without modifying PEM files", () => {
  const beforeLoad = readFileSync(projectPaths().certificate, "utf8");
  const first = loadFactoryCertificate(projectPaths(), new FixedClock());
  const afterFirst = readFileSync(projectPaths().certificate, "utf8");
  const second = loadFactoryCertificate(projectPaths(), new FixedClock());
  const afterSecond = readFileSync(projectPaths().certificate, "utf8");

  assert.equal(first.fingerprintSha256, second.fingerprintSha256);
  assert.deepEqual(first, second);
  assert.equal(beforeLoad, afterFirst);
  assert.equal(beforeLoad, afterSecond);
});

test("reports a missing file without a stack or sensitive contents", () => {
  withFixture((paths, directory) => {
    const missing = { ...paths, certificate: join(directory, "missing.crt") };
    assert.throws(
      () => loadFactoryCertificate(missing, new FixedClock()),
      certificateError("FILE_NOT_FOUND"),
    );
  });
});

test("rejects malformed certificate, key, and CA", () => {
  withFixture((paths) => {
    writeFileSync(paths.certificate, "not a PEM", "utf8");
    assert.throws(
      () => loadFactoryCertificate(paths, new FixedClock()),
      certificateError("INVALID_PEM"),
    );
  });
  withFixture((paths) => {
    writeFileSync(paths.privateKey, "not a key", "utf8");
    assert.throws(
      () => loadFactoryCertificate(paths, new FixedClock()),
      certificateError("INVALID_PEM"),
    );
  });
  withFixture((paths) => {
    writeFileSync(paths.ca, "not a CA", "utf8");
    assert.throws(
      () => loadFactoryCertificate(paths, new FixedClock()),
      certificateError("INVALID_PEM"),
    );
  });
});

test("injected clock detects a device certificate not yet valid or expired", () => {
  assert.throws(
    () =>
      loadFactoryCertificate(
        projectPaths(),
        new FixedClock("2020-01-01T00:00:00.000Z"),
      ),
    certificateError("CERTIFICATE_NOT_YET_VALID"),
  );
  assert.throws(
    () =>
      loadFactoryCertificate(
        projectPaths(),
        new FixedClock("2040-01-01T00:00:00.000Z"),
      ),
    certificateError("CERTIFICATE_EXPIRED"),
  );
});

test("CA validity window has specific temporal errors", () => {
  const ca = new X509Certificate(readFileSync(projectPaths().ca, "utf8"));

  assert.throws(
    () =>
      validateCertificateValidity(
        ca,
        Date.parse("2020-01-01T00:00:00.000Z"),
        "ca",
      ),
    certificateError("CA_NOT_YET_VALID", /CA certificate is not yet valid/),
  );
  assert.throws(
    () =>
      validateCertificateValidity(
        ca,
        Date.parse("2040-01-01T00:00:00.000Z"),
        "ca",
      ),
    certificateError("CA_EXPIRED", /CA certificate has expired/),
  );
});

test("rejects a mismatched private key generated in memory", () => {
  withFixture((paths) => {
    const { privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    writeFileSync(paths.privateKey, privateKey, "utf8");

    assert.throws(
      () => loadFactoryCertificate(paths, new FixedClock()),
      certificateError("KEY_MISMATCH"),
    );
  });
});

test("rejects an incorrect CA even when its PEM is valid", () => {
  withFixture((paths) => {
    const incorrectCa = { ...paths, ca: paths.certificate };
    assert.throws(
      () => loadFactoryCertificate(incorrectCa, new FixedClock()),
      certificateError("INVALID_CA"),
    );
  });
});

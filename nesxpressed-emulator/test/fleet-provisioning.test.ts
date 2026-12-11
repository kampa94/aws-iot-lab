import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { deviceCertificatePath } from "../src/provisioning/device-certificates";
import {
  provisionFleetDevice,
  registerThingGateHint,
  registerThingRejectionMessage,
} from "../src/provisioning/fleet-provisioning";

function optionsFor(deviceCertsDir: string, deviceId: string) {
  return {
    endpoint: "example.iot.eu-west-1.amazonaws.com",
    templateName: "nexpressed-fleet-provisioning",
    deviceId,
    claimCertificatePath: join(deviceCertsDir, "claim-cert.pem"),
    claimPrivateKeyPath: join(deviceCertsDir, "claim-key.pem"),
    rootCAPath: join(deviceCertsDir, "AmazonRootCA1.pem"),
    deviceCertsDir,
  } as const;
}

test("refuses to overwrite the certificate of an already provisioned device", async () => {
  const directory = mkdtempSync(join("/tmp/opencode", "nesxpressed-fleet-"));
  try {
    const certificatePath = deviceCertificatePath(directory, "dev-1");
    mkdirSync(dirname(certificatePath), { recursive: true });
    writeFileSync(certificatePath, "-----BEGIN CERTIFICATE-----\n", "utf8");

    await assert.rejects(
      provisionFleetDevice(optionsFor(directory, "dev-1")),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /"dev-1" is already provisioned/);
        assert.match(error.message, /Refusing to overwrite/);
        assert.match(error.message, /aws iot update-certificate/);
        assert.match(error.message, /aws iot delete-thing/);
        // The guard runs before any file or network requirement is checked.
        assert.doesNotMatch(error.message, /Claim certificate not found/);
        return true;
      },
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("missing claim material is reported when the device is not provisioned yet", async () => {
  const directory = mkdtempSync(join("/tmp/opencode", "nesxpressed-fleet-"));
  try {
    await assert.rejects(
      provisionFleetDevice(optionsFor(directory, "dev-2")),
      /Claim certificate not found/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("403 AccessDenied on RegisterThing explains the onboard-list gate", () => {
  const message = registerThingRejectionMessage({
    statusCode: 403,
    errorCode: "AccessDenied",
    errorMessage: "Access Denied.",
  });

  assert.match(
    message,
    /^RegisterThing rejected: status 403, code AccessDenied: Access Denied\./,
  );
  assert.match(message, /onboard_list/);
  assert.match(message, /gate pre-provisioning/);
  assert.match(message, /nexpressed-onboard-hook/);
});

test("non-403 RegisterThing rejections keep the plain message", () => {
  const message = registerThingRejectionMessage({
    statusCode: 400,
    errorCode: "InvalidRequest",
    errorMessage: "Bad request.",
  });

  assert.match(
    message,
    /^RegisterThing rejected: status 400, code InvalidRequest: Bad request\.\.$/,
  );
  assert.equal(registerThingGateHint(undefined), "");
  assert.equal(
    registerThingGateHint({ statusCode: 400, errorCode: "InvalidRequest" }),
    "",
  );
});

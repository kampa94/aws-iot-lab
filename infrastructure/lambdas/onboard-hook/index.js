"use strict";

/**
 * Pre-provisioning hook for AWS IoT fleet provisioning by claim.
 *
 * Input (payload version 2020-04-01, AWS IoT developer guide,
 * "Pre-provisioning hooks"):
 *   {
 *     claimCertificateId, certificateId, certificatePem,
 *     templateArn, clientId,
 *     parameters: { <string>: <string>, ... }   // from RegisterThing
 *   }
 * The emulator registers things with parameters: { ThingName: deviceId },
 * so the device id arrives as parameters.ThingName.
 *
 * Output: { allowProvisioning: <bool>, parameterOverrides: {} }.
 *
 * The device may provision only when onboard_list holds a row with
 * device_id = ThingName and status = 'pending'. The single UPDATE flips
 * the row to 'claimed', so concurrent requests cannot double-claim.
 * When the onboard_list row carries a non-null owner (Cognito sub), the
 * same transaction upserts device_ownership, so the machine belongs to
 * that user as soon as the provisioning completes.
 * Everything else (missing parameter, missing secret, DB error, failed
 * ownership write) fails closed with allowProvisioning: false: the
 * transaction rolls back and the row stays 'pending'.
 */

const { SecretsManagerClient, GetSecretValueCommand } = require("@aws-sdk/client-secrets-manager");
const { Client } = require("pg");

const SECRET_ARN = process.env.SECRET_ARN;
const DBNAME = process.env.DBNAME;

/** Module-level cache: the secret is fetched once per warm container. */
let cachedSecret = null;

const DENY = { allowProvisioning: false, parameterOverrides: {} };

async function loadSecret() {
  if (cachedSecret !== null) {
    return cachedSecret;
  }
  const secretsManager = new SecretsManagerClient({});
  const response = await secretsManager.send(
    new GetSecretValueCommand({ SecretId: SECRET_ARN }),
  );
  if (typeof response.SecretString !== "string") {
    throw new Error(`Secret "${SECRET_ARN}" returned no SecretString.`);
  }
  cachedSecret = JSON.parse(response.SecretString);
  return cachedSecret;
}

/**
 * Atomically claims a pending onboard_list row and records the owner.
 * Returns true only when exactly one pending row existed for the device id
 * and the whole transaction committed.
 */
async function claimDevice(deviceId) {
  const secret = await loadSecret();
  const client = new Client({
    host: secret.host,
    port: Number(secret.port) || 5432,
    user: secret.username,
    password: secret.password,
    database: DBNAME || secret.dbname,
    // RDS accepts TLS; certificate verification is skipped in this stack.
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 3000,
    query_timeout: 3000,
  });
  try {
    await client.connect();
    await client.query("BEGIN");
    try {
      const result = await client.query(
        "UPDATE onboard_list " +
          "SET status = 'claimed', claimed_at = now() " +
          "WHERE device_id = $1 AND status = 'pending' " +
          "RETURNING device_id, owner",
        [deviceId],
      );
      if (result.rowCount !== 1) {
        await client.query("ROLLBACK");
        return false;
      }
      const owner = result.rows[0].owner;
      if (owner !== null && owner !== undefined) {
        // Upsert: a re-provisioned machine keeps one ownership row.
        await client.query(
          "INSERT INTO device_ownership (device_id, user_sub) " +
            "VALUES ($1, $2) " +
            "ON CONFLICT (device_id) DO UPDATE " +
            "SET user_sub = EXCLUDED.user_sub, updated_at = now()",
          [deviceId, owner],
        );
      }
      await client.query("COMMIT");
      return true;
    } catch (error) {
      // Ownership write failed: undo the claim, the row stays 'pending'.
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  } finally {
    await client.end();
  }
}

exports.handler = async (event) => {
  let deviceId;
  try {
    const parameters = (event && event.parameters) || {};
    deviceId = parameters.ThingName;

    if (typeof deviceId !== "string" || deviceId.length === 0) {
      console.error(
        "Pre-provisioning hook denied: parameters.ThingName is missing. Event:",
        JSON.stringify(event),
      );
      return DENY;
    }

    const claimed = await claimDevice(deviceId);
    if (!claimed) {
      console.warn(
        `Pre-provisioning hook denied: device "${deviceId}" has no pending ` +
          "row in onboard_list (absent or already claimed).",
      );
      return DENY;
    }

    console.log(`Pre-provisioning hook allowed device "${deviceId}".`);
    return { allowProvisioning: true, parameterOverrides: {} };
  } catch (error) {
    console.error(
      `Pre-provisioning hook failed closed for device "${deviceId}":`,
      error instanceof Error ? error.stack : String(error),
    );
    return DENY;
  }
};

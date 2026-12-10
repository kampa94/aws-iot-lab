import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildLatestQuery,
  buildWindowQuery,
} from "../src/lib/query-params";
import { parseTimeWindow } from "../src/lib/validate";

test("builds the latest query with descending order and Limit 1", () => {
  assert.deepEqual(buildLatestQuery("nexpressed-telemetry", "device-001"), {
    TableName: "nexpressed-telemetry",
    KeyConditionExpression: "#deviceId = :deviceId",
    ExpressionAttributeNames: { "#deviceId": "deviceId" },
    ExpressionAttributeValues: { ":deviceId": "device-001" },
    ScanIndexForward: false,
    Limit: 1,
  });
});

test("maps reserved timestamp and uses normalized BETWEEN boundaries", () => {
  const window = parseTimeWindow(
    "2026-12-10T13:08:22.946+01:00",
    "2026-12-10T12:28:22.946Z",
  );
  const query = buildWindowQuery(
    "nexpressed-telemetry",
    "device-001",
    window.from,
    window.to,
    25,
  );

  assert.equal(
    query.KeyConditionExpression,
    "#deviceId = :deviceId AND #ts BETWEEN :from AND :to",
  );
  assert.deepEqual(query.ExpressionAttributeNames, {
    "#deviceId": "deviceId",
    "#ts": "timestamp",
  });
  assert.deepEqual(query.ExpressionAttributeValues, {
    ":deviceId": "device-001",
    ":from": "2026-12-10T12:08:22.946Z",
    ":to": "2026-12-10T12:28:22.946Z",
  });
  assert.equal(query.ScanIndexForward, false);
  assert.equal(query.Limit, 25);
});

test("passes through ExclusiveStartKey and supports uncapped window queries", () => {
  const key = { deviceId: "device-001", timestamp: "2026-12-10T12:08:22.946Z" };
  const paginated = buildWindowQuery(
    "table",
    "device-001",
    "2026-12-10T00:00:00.000Z",
    "2026-12-10T01:00:00.000Z",
    100,
    key,
  );
  assert.deepEqual(paginated.ExclusiveStartKey, key);

  const uncapped = buildWindowQuery(
    "table",
    "device-001",
    "2026-12-10T00:00:00.000Z",
    "2026-12-10T01:00:00.000Z",
  );
  assert.equal(Object.hasOwn(uncapped, "Limit"), false);
  assert.equal(Object.hasOwn(uncapped, "ExclusiveStartKey"), false);
});

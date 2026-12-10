import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DEFAULT_TELEMETRY_LIMIT,
  LimitExceededError,
  parseBucket,
  parseDeviceId,
  parseIso,
  parseLimit,
  parseTimeWindow,
  ValidationError,
} from "../src/lib/validate";

test("normalizes ISO timestamps with Z, offsets, and date-only values", () => {
  assert.equal(
    parseIso("2026-12-10T12:08:22.946Z", "from"),
    "2026-12-10T12:08:22.946Z",
  );
  assert.equal(
    parseIso("2026-12-10T13:08:22.946+01:00", "from"),
    "2026-12-10T12:08:22.946Z",
  );
  assert.equal(
    parseIso("2026-12-10", "to"),
    "2026-12-10T00:00:00.000Z",
  );
});

test("rejects missing, empty, and invalid ISO values", () => {
  for (const value of [
    undefined,
    "",
    "   ",
    "not-a-date",
    "12/10/2026",
    "2026-02-30",
  ]) {
    assert.throws(() => parseIso(value, "from"), ValidationError);
  }
});

test("accepts equal boundaries and rejects from after to", () => {
  const equal = parseTimeWindow("2026-12-10T00:00:00Z", "2026-12-10");
  assert.deepEqual(equal, {
    from: "2026-12-10T00:00:00.000Z",
    to: "2026-12-10T00:00:00.000Z",
  });
  assert.throws(
    () => parseTimeWindow("2026-12-11", "2026-12-10"),
    /from must be less than or equal to to/,
  );
});

test("uses the default limit and accepts both inclusive boundaries", () => {
  assert.equal(parseLimit(undefined), DEFAULT_TELEMETRY_LIMIT);
  assert.equal(parseLimit("1"), 1);
  assert.equal(parseLimit("100"), 100);
});

test("maps malformed limits to validation errors and 101 to limit exceeded", () => {
  for (const value of ["", "abc", "1.5", "0", "-1"]) {
    assert.throws(() => parseLimit(value), (error: unknown) => {
      assert.ok(error instanceof ValidationError);
      assert.ok(!(error instanceof LimitExceededError));
      return true;
    });
  }
  assert.throws(() => parseLimit("101"), LimitExceededError);
});

test("requires bucket to be a positive integer number of seconds", () => {
  assert.equal(parseBucket("1"), 1);
  assert.equal(parseBucket("60"), 60);
  for (const value of [undefined, "", "abc", "1.5", "0", "-60"]) {
    assert.throws(() => parseBucket(value), ValidationError);
  }
});

test("trims deviceId and rejects blank identifiers", () => {
  assert.equal(parseDeviceId("  device-001  "), "device-001");
  for (const value of [undefined, "", "   "]) {
    assert.throws(() => parseDeviceId(value), ValidationError);
  }
});

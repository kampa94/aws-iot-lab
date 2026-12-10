import assert from "node:assert/strict";
import { test } from "node:test";

import { aggregateBuckets } from "../src/lib/aggregate";

test("aggregates avg, min, and max over 60 second buckets", () => {
  const buckets = aggregateBuckets(
    [
      {
        timestamp: "2026-12-10T12:00:10.000Z",
        waterMl: 10,
        coffeeG: 5,
        temperatureC: 90,
        espressosBrewed: 1,
      },
      {
        timestamp: "2026-12-10T12:00:20.000Z",
        waterMl: 20,
        temperatureC: 100,
        espressosBrewed: 3,
      },
      {
        timestamp: "2026-12-10T12:01:00.000Z",
        waterMl: 30,
        coffeeG: 9,
        temperatureC: 92,
        espressosBrewed: 4,
      },
    ],
    60,
  );

  assert.deepEqual(buckets, [
    {
      bucketStart: "2026-12-10T12:00:00.000Z",
      count: 2,
      waterMl: { avg: 15, min: 10, max: 20 },
      coffeeG: { avg: 5, min: 5, max: 5 },
      temperatureC: { avg: 95, min: 90, max: 100 },
      espressosBrewed: { avg: 2, min: 1, max: 3 },
    },
    {
      bucketStart: "2026-12-10T12:01:00.000Z",
      count: 1,
      waterMl: { avg: 30, min: 30, max: 30 },
      coffeeG: { avg: 9, min: 9, max: 9 },
      temperatureC: { avg: 92, min: 92, max: 92 },
      espressosBrewed: { avg: 4, min: 4, max: 4 },
    },
  ]);
});

test("filters missing and non-finite numeric fields and omits empty statistics", () => {
  const buckets = aggregateBuckets(
    [
      {
        timestamp: "2026-12-10T12:00:00.000Z",
        waterMl: Number.NaN,
        coffeeG: Number.POSITIVE_INFINITY,
      },
      { timestamp: "2026-12-10T12:00:01.000Z", waterMl: 40 },
    ],
    60,
  );

  assert.deepEqual(buckets, [
    {
      bucketStart: "2026-12-10T12:00:00.000Z",
      count: 2,
      waterMl: { avg: 40, min: 40, max: 40 },
    },
  ]);
  assert.equal(Object.hasOwn(buckets[0] ?? {}, "coffeeG"), false);
  assert.equal(Object.hasOwn(buckets[0] ?? {}, "temperatureC"), false);
});

test("omits empty buckets and sorts buckets independently of input order", () => {
  const buckets = aggregateBuckets(
    [
      { timestamp: "2026-12-10T12:05:00.000Z", waterMl: 50 },
      { timestamp: "2026-12-10T12:00:00.000Z", waterMl: 10 },
    ],
    60,
  );

  assert.deepEqual(
    buckets.map((bucket) => bucket.bucketStart),
    ["2026-12-10T12:00:00.000Z", "2026-12-10T12:05:00.000Z"],
  );
});

test("places timestamps immediately before and exactly on a bucket edge", () => {
  const buckets = aggregateBuckets(
    [
      { timestamp: "2026-12-10T12:00:59.999Z" },
      { timestamp: "2026-12-10T12:01:00.000Z" },
    ],
    60,
  );

  assert.deepEqual(buckets, [
    { bucketStart: "2026-12-10T12:00:00.000Z", count: 1 },
    { bucketStart: "2026-12-10T12:01:00.000Z", count: 1 },
  ]);
});

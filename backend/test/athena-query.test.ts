import assert from "node:assert/strict";
import { test } from "node:test";

import {
    buildArchiveQuery,
    escapeSqlString,
    mapArchiveRows,
} from "../src/lib/athena-query";

const PARAMETERS = {
    database: "nexpressed_telemetry_archive",
    table: "telemetry",
    deviceId: "device-001",
    window: {
        from: "2026-11-01T00:00:00.000Z",
        to: "2026-12-20T23:59:59.999Z",
    },
    bucketSeconds: 3600,
};

test("builds the archive aggregation SQL with the validated values", () => {
    const query = buildArchiveQuery(PARAMETERS);

    assert.equal(
        query,
        [
            "SELECT FROM_UNIXTIME(FLOOR(TO_UNIXTIME(FROM_ISO8601_TIMESTAMP(\"timestamp\")) / 3600) * 3600) AS bucket_start,",
            "COUNT(*) AS count,",
            "AVG(waterml) AS waterml_avg,",
            "MIN(waterml) AS waterml_min,",
            "MAX(waterml) AS waterml_max,",
            "AVG(coffeeg) AS coffeeg_avg,",
            "MIN(coffeeg) AS coffeeg_min,",
            "MAX(coffeeg) AS coffeeg_max,",
            "AVG(temperaturec) AS temperaturec_avg,",
            "MIN(temperaturec) AS temperaturec_min,",
            "MAX(temperaturec) AS temperaturec_max,",
            "AVG(espressosbrewed) AS espressosbrewed_avg,",
            "MIN(espressosbrewed) AS espressosbrewed_min,",
            "MAX(espressosbrewed) AS espressosbrewed_max",
            'FROM "nexpressed_telemetry_archive"."telemetry"',
            "WHERE ingest_date BETWEEN '2026-11-01' AND '2026-12-20'",
            "AND deviceid = 'device-001'",
            "AND \"timestamp\" BETWEEN '2026-11-01T00:00:00.000Z' AND '2026-12-20T23:59:59.999Z'",
            "GROUP BY 1",
            "ORDER BY bucket_start",
        ].join("\n"),
    );
});

test("escapes single quotes in every string literal", () => {
    assert.equal(escapeSqlString("plain"), "plain");
    assert.equal(escapeSqlString("o'clock"), "o''clock");
    assert.equal(escapeSqlString("''"), "''''");

    const query = buildArchiveQuery({
        ...PARAMETERS,
        deviceId: "dev'; DROP TABLE telemetry;--",
    });
    assert.match(query, /deviceid = 'dev''; DROP TABLE telemetry;--'/);
    assert.doesNotMatch(query, /'dev';/);
});

test("maps Athena rows to the shared bucket shape", () => {
    const buckets = mapArchiveRows([
        {
            bucket_start: "2026-12-20 12:00:00.000",
            count: "4",
            waterml_avg: "50.5",
            waterml_min: "10",
            waterml_max: "91",
            coffeeg_avg: "8",
            coffeeg_min: "8",
            coffeeg_max: "8",
            temperaturec_avg: "93",
            temperaturec_min: "90",
            temperaturec_max: "95",
            espressosbrewed_avg: "2",
            espressosbrewed_min: "1",
            espressosbrewed_max: "3",
        },
    ]);

    assert.deepEqual(buckets, [
        {
            bucketStart: "2026-12-20T12:00:00.000Z",
            count: 4,
            waterMl: {avg: 50.5, min: 10, max: 91},
            coffeeG: {avg: 8, min: 8, max: 8},
            temperatureC: {avg: 93, min: 90, max: 95},
            espressosBrewed: {avg: 2, min: 1, max: 3},
        },
    ]);
});

test("skips rows with a bad bucket start or count and omits broken statistics", () => {
    const buckets = mapArchiveRows([
        {bucket_start: "not a timestamp", count: "1"},
        {bucket_start: "2026-12-20 12:00:00.000", count: "NaN"},
        {
            bucket_start: "2026-12-20 12:00:00.000",
            count: "2",
            waterml_avg: "not-a-number",
            waterml_min: "10",
            waterml_max: "91",
        },
    ]);

    assert.deepEqual(buckets, [
        {
            bucketStart: "2026-12-20T12:00:00.000Z",
            count: 2,
        },
    ]);
});

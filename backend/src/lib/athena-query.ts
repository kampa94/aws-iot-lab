import type {TelemetryBucket} from "./aggregate";
import type {TimeWindow} from "./validate";

/** Input of the archive aggregation; every value is already validated. */
export interface ArchiveQueryParameters {
    readonly database: string;
    readonly table: string;
    readonly deviceId: string;
    readonly window: TimeWindow;
    readonly bucketSeconds: number;
}

/** One Athena result row, already flattened to its cell values. */
export type ArchiveRow = Record<string, string | null>;

const FIELD_ALIASES = [
    "waterml",
    "coffeeg",
    "temperaturec",
    "espressosbrewed",
] as const;

/** Doubles single quotes: the only string literal this builder produces. */
export function escapeSqlString(value: string): string {
    return value.replaceAll("'", "''");
}

function fieldSelection(alias: string): string[] {
    return [
        `AVG(${alias}) AS ${alias}_avg`,
        `MIN(${alias}) AS ${alias}_min`,
        `MAX(${alias}) AS ${alias}_max`,
    ];
}

/**
 * Builds the archive aggregation SQL. The bucket start is computed on the
 * `timestamp` column so the bucketing matches the DynamoDB aggregate, the
 * `ingest_date` partition range prunes the S3 scan, and the device filter
 * keeps one machine's history out of the others'. Identifiers are double
 * quoted: Athena engine v3 rejects backquoted identifiers.
 */
export function buildArchiveQuery(parameters: ArchiveQueryParameters): string {
    const database = escapeSqlString(parameters.database);
    const table = escapeSqlString(parameters.table);
    const deviceId = escapeSqlString(parameters.deviceId);
    const fromPartition = parameters.window.from.slice(0, 10);
    const toPartition = parameters.window.to.slice(0, 10);
    const fromTimestamp = escapeSqlString(parameters.window.from);
    const toTimestamp = escapeSqlString(parameters.window.to);

    // One SELECT projection per line, joined with commas: Athena rejects a
    // comma-less projection list, and line breaks alone do not separate
    // projections in Presto/Trino SQL.
    const projections = [
        "FROM_UNIXTIME(FLOOR(TO_UNIXTIME(FROM_ISO8601_TIMESTAMP(\"timestamp\")) / "
            + `${parameters.bucketSeconds}) * ${parameters.bucketSeconds}) AS bucket_start`,
        "COUNT(*) AS count",
        ...FIELD_ALIASES.flatMap(fieldSelection),
    ].join(",\n");

    return [
        `SELECT ${projections}`,
        `FROM "${database}"."${table}"`,
        `WHERE ingest_date BETWEEN '${fromPartition}' AND '${toPartition}'`,
        `AND deviceid = '${deviceId}'`,
        `AND \"timestamp\" BETWEEN '${fromTimestamp}' AND '${toTimestamp}'`,
        "GROUP BY 1",
        "ORDER BY bucket_start",
    ].join("\n");
}

function numericStatistics(
    row: ArchiveRow,
    alias: string,
): {avg: number; min: number; max: number} | undefined {
    const avg = Number(row[`${alias}_avg`]);
    const min = Number(row[`${alias}_min`]);
    const max = Number(row[`${alias}_max`]);
    if (!Number.isFinite(avg) || !Number.isFinite(min) || !Number.isFinite(max)) {
        return undefined;
    }
    return {avg, min, max};
}

/** Parses the Athena `FROM_UNIXTIME` serialization ("YYYY-MM-DD HH:MM:SS.mmm") as UTC. */
function parseAthenaTimestamp(value: string | null): number | undefined {
    if (value === null || value.length === 0) {
        return undefined;
    }
    const isoCandidate = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
    const timestamp = Date.parse(isoCandidate);
    return Number.isFinite(timestamp) ? timestamp : undefined;
}

/** Maps Athena rows to the same bucket shape used by the DynamoDB aggregate. */
export function mapArchiveRows(
    rows: readonly ArchiveRow[],
): TelemetryBucket[] {
    const buckets: TelemetryBucket[] = [];
    for (const row of rows) {
        const bucketStart = parseAthenaTimestamp(row.bucket_start ?? null);
        const count = Number(row.count);
        if (bucketStart === undefined || !Number.isSafeInteger(count)) {
            continue;
        }
        const waterMl = numericStatistics(row, "waterml");
        const coffeeG = numericStatistics(row, "coffeeg");
        const temperatureC = numericStatistics(row, "temperaturec");
        const espressosBrewed = numericStatistics(row, "espressosbrewed");
        buckets.push({
            bucketStart: new Date(bucketStart).toISOString(),
            count,
            ...(waterMl === undefined ? {} : {waterMl}),
            ...(coffeeG === undefined ? {} : {coffeeG}),
            ...(temperatureC === undefined ? {} : {temperatureC}),
            ...(espressosBrewed === undefined ? {} : {espressosBrewed}),
        });
    }
    return buckets;
}

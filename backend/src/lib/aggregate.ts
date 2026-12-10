import type {TelemetryItem} from "./query-params";

export const AGGREGATE_FIELDS = [
    "waterMl",
    "coffeeG",
    "temperatureC",
    "espressosBrewed",
] as const;

export type AggregateField = (typeof AGGREGATE_FIELDS)[number];

export interface NumericStatistics {
    readonly avg: number;
    readonly min: number;
    readonly max: number;
}

export interface TelemetryBucket {
    readonly bucketStart: string;
    readonly count: number;
    readonly waterMl?: NumericStatistics;
    readonly coffeeG?: NumericStatistics;
    readonly temperatureC?: NumericStatistics;
    readonly espressosBrewed?: NumericStatistics;
}

interface MutableStatistics {
    sum: number;
    count: number;
    min: number;
    max: number;
}

interface MutableBucket {
    count: number;
    readonly statistics: Map<AggregateField, MutableStatistics>;
}

function addValue(
    bucket: MutableBucket,
    field: AggregateField,
    value: number,
): void {
    const current = bucket.statistics.get(field);
    if (current === undefined) {
        bucket.statistics.set(field, {
            sum: value,
            count: 1,
            min: value,
            max: value,
        });
        return;
    }
    current.sum += value;
    current.count += 1;
    current.min = Math.min(current.min, value);
    current.max = Math.max(current.max, value);
}

function immutableStatistics(values: MutableStatistics): NumericStatistics {
    return {
        avg: values.sum / values.count,
        min: values.min,
        max: values.max,
    };
}

export function aggregateBuckets(
    items: readonly TelemetryItem[],
    bucketSeconds: number,
): TelemetryBucket[] {
    const bucketMilliseconds = bucketSeconds * 1000;
    if (
        !Number.isSafeInteger(bucketSeconds) ||
        bucketSeconds < 1 ||
        !Number.isSafeInteger(bucketMilliseconds)
    ) {
        throw new RangeError("bucketSeconds must produce a positive safe millisecond interval.");
    }

    const buckets = new Map<number, MutableBucket>();
    for (const item of items) {
        if (typeof item.timestamp !== "string") {
            continue;
        }
        const timestamp = Date.parse(item.timestamp);
        if (!Number.isFinite(timestamp)) {
            continue;
        }
        const bucketIndex = Math.floor(timestamp / bucketMilliseconds);
        let bucket = buckets.get(bucketIndex);
        if (bucket === undefined) {
            bucket = {count: 0, statistics: new Map()};
            buckets.set(bucketIndex, bucket);
        }
        bucket.count += 1;

        for (const field of AGGREGATE_FIELDS) {
            const value = item[field];
            if (typeof value === "number" && Number.isFinite(value)) {
                addValue(bucket, field, value);
            }
        }
    }

    return [...buckets.entries()]
        .sort(([left], [right]) => left - right)
        .map(([bucketIndex, bucket]) => {
            const result: TelemetryBucket = {
                bucketStart: new Date(bucketIndex * bucketMilliseconds).toISOString(),
                count: bucket.count,
            };
            for (const field of AGGREGATE_FIELDS) {
                const statistics = bucket.statistics.get(field);
                if (statistics !== undefined) {
                    Reflect.set(result, field, immutableStatistics(statistics));
                }
            }
            return result;
        });
}

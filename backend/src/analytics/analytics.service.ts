import {Inject, Injectable, ServiceUnavailableException,} from "@nestjs/common";

import {BACKEND_CONFIGURATION, BackendConfiguration,} from "../config/configuration";
import {AthenaError, ATHENA_CLIENT, type AthenaQueryPort, type AthenaResult,} from "./athena-client";
import {
    buildArchiveQuery,
    mapArchiveRows,
    type ArchiveRow,
} from "../lib/athena-query";
import type {TelemetryBucket} from "../lib/aggregate";
import {validateRequest} from "../lib/http-validation";
import {
    parseBucket,
    parseDeviceId,
    parseTimeWindow,
} from "../lib/validate";

@Injectable()
export class AnalyticsService {
    public constructor(
        @Inject(ATHENA_CLIENT) private readonly athena: AthenaQueryPort,
        @Inject(BACKEND_CONFIGURATION)
        private readonly configuration: BackendConfiguration,
    ) {
    }

    /**
     * Long-window aggregation on the S3 archive via Athena: the same bucket
     * shape as the DynamoDB aggregate, but sourced beyond the TTL.
     */
    public async archiveAggregate(
        deviceIdValue: unknown,
        fromValue: unknown,
        toValue: unknown,
        bucketValue: unknown,
    ): Promise<{ buckets: TelemetryBucket[] }> {
        const parameters = validateRequest(() => ({
            deviceId: parseDeviceId(deviceIdValue),
            window: parseTimeWindow(fromValue, toValue),
            bucket: parseBucket(bucketValue),
        }));
        const archive = this.configuration.telemetryArchive;
        if (archive === undefined) {
            throw new ServiceUnavailableException(
                "Telemetry archive is not configured.",
            );
        }
        const query = buildArchiveQuery({
            database: archive.database,
            table: archive.table,
            deviceId: parameters.deviceId,
            window: parameters.window,
            bucketSeconds: parameters.bucket,
        });
        const executionId = await this.call(() => this.athena.start(query));
        await this.call(() => this.athena.waitUntilFinished(executionId));
        const result = await this.call(() =>
            this.athena.results(executionId),
        );
        return {buckets: mapArchiveRows(this.toArchiveRows(result))};
    }

    /** Pairs each row with its column labels: Athena gives cells by position. */
    private toArchiveRows(result: AthenaResult): ArchiveRow[] {
        return result.rows.map((row) => {
            const mapped: ArchiveRow = {};
            result.columns.forEach((column, index) => {
                mapped[column] = row.Data?.[index]?.VarCharValue ?? null;
            });
            return mapped;
        });
    }

    private async call<Value>(operation: () => Promise<Value>): Promise<Value> {
        try {
            return await operation();
        } catch (error: unknown) {
            if (error instanceof AthenaError) {
                throw new ServiceUnavailableException(error.message);
            }
            throw error;
        }
    }
}

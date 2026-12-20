import {
    Inject,
    Injectable,
    NotFoundException,
    ServiceUnavailableException,
} from "@nestjs/common";

import {BACKEND_CONFIGURATION, BackendConfiguration,} from "../config/configuration";
import {DynamoError, DynamoService} from "../dynamo/dynamo.service";
import {aggregateBuckets, TelemetryBucket} from "../lib/aggregate";
import {parseMaintenance, MaintenanceStatus} from "../lib/maintenance";
import {validateRequest} from "../lib/http-validation";
import {paginate} from "../lib/paginate";
import {buildLatestQuery, buildWindowQuery, QueryKey, TelemetryItem,} from "../lib/query-params";
import {
    parseBucket,
    parseDeviceId,
    parseLimit,
    parseTimeWindow,
} from "../lib/validate";

@Injectable()
export class TelemetryService {
    public constructor(
        private readonly dynamo: DynamoService,
        @Inject(BACKEND_CONFIGURATION)
        private readonly configuration: BackendConfiguration,
    ) {
    }

    public async latest(deviceIdValue: unknown): Promise<TelemetryItem> {
        const deviceId = validateRequest(() => parseDeviceId(deviceIdValue));
        const page = await this.call(() =>
            this.dynamo.queryPage(
                buildLatestQuery(this.configuration.telemetryTable, deviceId),
            ),
        );
        const item = page.items[0];
        if (item === undefined) {
            throw new NotFoundException(
                `No telemetry found for device "${deviceId}".`,
            );
        }
        return item;
    }

    public async telemetryWindow(
        deviceIdValue: unknown,
        fromValue: unknown,
        toValue: unknown,
        limitValue: unknown,
    ): Promise<{ items: TelemetryItem[] }> {
        const parameters = validateRequest(() => ({
            deviceId: parseDeviceId(deviceIdValue),
            window: parseTimeWindow(fromValue, toValue),
            limit: parseLimit(limitValue),
        }));
        const items = await this.call(() =>
            paginate<TelemetryItem, QueryKey>(
                async (exclusiveStartKey) =>
                    this.dynamo.queryPage(
                        buildWindowQuery(
                            this.configuration.telemetryTable,
                            parameters.deviceId,
                            parameters.window.from,
                            parameters.window.to,
                            parameters.limit,
                            exclusiveStartKey,
                        ),
                    ),
                parameters.limit,
            ),
        );
        return {items};
    }

    public async aggregate(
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
        const items = await this.call(() =>
            paginate<TelemetryItem, QueryKey>(
                async (exclusiveStartKey) =>
                    this.dynamo.queryPage(
                        buildWindowQuery(
                            this.configuration.telemetryTable,
                            parameters.deviceId,
                            parameters.window.from,
                            parameters.window.to,
                            undefined,
                            exclusiveStartKey,
                        ),
                    ),
            ),
        );
        return {buckets: aggregateBuckets(items, parameters.bucket)};
    }

    public async maintenance(deviceIdValue: unknown): Promise<MaintenanceStatus> {
        const deviceId = validateRequest(() => parseDeviceId(deviceIdValue));
        const item = await this.call(() =>
            this.dynamo.queryPage(
                buildLatestQuery(this.configuration.telemetryTable, deviceId),
            ),
        );
        const latest = item.items[0];
        if (latest === undefined) {
            throw new NotFoundException(
                `No telemetry found for device "${deviceId}".`,
            );
        }
        return parseMaintenance(deviceId, latest);
    }

    private async call<Value>(operation: () => Promise<Value>): Promise<Value> {
        try {
            return await operation();
        } catch (error: unknown) {
            return this.translate(error);
        }
    }

    /** Single translation point from the DynamoDB errors to HTTP. */
    private translate(error: unknown): never {
        if (error instanceof DynamoError) {
            throw new ServiceUnavailableException(error.message);
        }
        throw error;
    }
}

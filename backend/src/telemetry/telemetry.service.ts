import {
    BadRequestException,
    Inject,
    Injectable,
    NotFoundException,
    UnprocessableEntityException,
} from "@nestjs/common";

import {BACKEND_CONFIGURATION, BackendConfiguration,} from "../config/configuration";
import {DynamoService} from "../dynamo/dynamo.service";
import {aggregateBuckets, TelemetryBucket} from "../lib/aggregate";
import {paginate} from "../lib/paginate";
import {buildLatestQuery, buildWindowQuery, QueryKey, TelemetryItem,} from "../lib/query-params";
import {
    LimitExceededError,
    parseBucket,
    parseDeviceId,
    parseLimit,
    parseTimeWindow,
    ValidationError,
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
        const deviceId = this.validate(() => parseDeviceId(deviceIdValue));
        const page = await this.dynamo.queryPage(
            buildLatestQuery(this.configuration.telemetryTable, deviceId),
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
        const parameters = this.validate(() => ({
            deviceId: parseDeviceId(deviceIdValue),
            window: parseTimeWindow(fromValue, toValue),
            limit: parseLimit(limitValue),
        }));
        const items = await paginate<TelemetryItem, QueryKey>(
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
        );
        return {items};
    }

    public async aggregate(
        deviceIdValue: unknown,
        fromValue: unknown,
        toValue: unknown,
        bucketValue: unknown,
    ): Promise<{ buckets: TelemetryBucket[] }> {
        const parameters = this.validate(() => ({
            deviceId: parseDeviceId(deviceIdValue),
            window: parseTimeWindow(fromValue, toValue),
            bucket: parseBucket(bucketValue),
        }));
        const items = await paginate<TelemetryItem, QueryKey>(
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
        );
        return {buckets: aggregateBuckets(items, parameters.bucket)};
    }

    private validate<Value>(validation: () => Value): Value {
        try {
            return validation();
        } catch (error: unknown) {
            if (error instanceof LimitExceededError) {
                throw new UnprocessableEntityException(error.message);
            }
            if (error instanceof ValidationError) {
                throw new BadRequestException(error.message);
            }
            throw error;
        }
    }
}

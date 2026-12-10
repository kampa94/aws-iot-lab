import {DescribeTableCommand, DynamoDBClient} from "@aws-sdk/client-dynamodb";
import {DynamoDBDocumentClient, QueryCommand} from "@aws-sdk/lib-dynamodb";
import {Inject, Injectable, Logger, ServiceUnavailableException,} from "@nestjs/common";

import {BACKEND_CONFIGURATION, BackendConfiguration,} from "../config/configuration";
import type {Page} from "../lib/paginate";
import type {QueryKey, QueryParameters, TelemetryItem,} from "../lib/query-params";

@Injectable()
export class DynamoService {
    private readonly logger = new Logger(DynamoService.name);
    private readonly tableName: string;
    private readonly documentClient: DynamoDBDocumentClient;

    public constructor(
        @Inject(BACKEND_CONFIGURATION) configuration: BackendConfiguration,
    ) {
        this.tableName = configuration.telemetryTable;
        const client = new DynamoDBClient({region: configuration.region});
        this.documentClient = DynamoDBDocumentClient.from(client);
    }

    public async describeTable(): Promise<void> {
        try {
            await this.documentClient.send(
                new DescribeTableCommand({TableName: this.tableName}),
            );
        } catch (error: unknown) {
            this.throwUnavailable("DescribeTable", error);
        }
    }

    public async queryPage(
        input: QueryParameters,
    ): Promise<Page<TelemetryItem, QueryKey>> {
        try {
            const output = await this.documentClient.send(new QueryCommand(input));
            return {
                items: (output.Items ?? []) as TelemetryItem[],
                ...(output.LastEvaluatedKey === undefined
                    ? {}
                    : {lastEvaluatedKey: output.LastEvaluatedKey as QueryKey}),
            };
        } catch (error: unknown) {
            this.throwUnavailable("Query", error);
        }
    }

    private throwUnavailable(operation: string, error: unknown): never {
        const name = error instanceof Error ? error.name : "UnknownError";
        const message =
            error instanceof Error ? error.message : "A non-error value was thrown.";
        this.logger.error(`DynamoDB ${operation} failed (${name}): ${message}`);
        throw new ServiceUnavailableException(
            `Telemetry storage is unavailable: DynamoDB ${operation} failed.`,
        );
    }
}

import {DescribeTableCommand, DynamoDBClient} from "@aws-sdk/client-dynamodb";
import {DynamoDBDocumentClient, QueryCommand} from "@aws-sdk/lib-dynamodb";
import {Inject, Injectable, Logger,} from "@nestjs/common";

import {BACKEND_CONFIGURATION, BackendConfiguration,} from "../config/configuration";
import {createUnavailableThrower} from "../lib/errors";
import type {Page} from "../lib/paginate";
import type {QueryKey, QueryParameters, TelemetryItem,} from "../lib/query-params";

/** DynamoDB is unreachable or not permitted: HTTP layer answers 503. */
export class DynamoError extends Error {
    public readonly code = "DYNAMO_UNAVAILABLE";

    public constructor(message: string) {
        super(message);
        this.name = "DynamoError";
    }
}

@Injectable()
export class DynamoService {
    private readonly logger = new Logger(DynamoService.name);
    private readonly tableName: string;
    private readonly documentClient: DynamoDBDocumentClient;
    private readonly throwUnavailable: (
        operation: string,
        error: unknown,
    ) => never;

    public constructor(
        @Inject(BACKEND_CONFIGURATION) configuration: BackendConfiguration,
    ) {
        this.tableName = configuration.telemetryTable;
        const client = new DynamoDBClient({region: configuration.region});
        this.documentClient = DynamoDBDocumentClient.from(client);
        this.throwUnavailable = createUnavailableThrower(
            this.logger,
            "DynamoDB",
            (operation) => new DynamoError(
                `Telemetry storage is unavailable: DynamoDB ${operation} failed.`,
            ),
        );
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
}

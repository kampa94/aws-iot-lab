import {
    AthenaClient,
    GetQueryExecutionCommand,
    GetQueryResultsCommand,
    StartQueryExecutionCommand,
    type GetQueryResultsOutput,
} from "@aws-sdk/client-athena";
import {Inject, Injectable, Logger,} from "@nestjs/common";

import {BACKEND_CONFIGURATION, BackendConfiguration,} from "../config/configuration";
import {createUnavailableThrower} from "../lib/errors";

/** Athena is unreachable, misconfigured, or the query failed: HTTP answers 503. */
export class AthenaError extends Error {
    public readonly code = "ATHENA_UNAVAILABLE";

    public constructor(message: string) {
        super(message);
        this.name = "AthenaError";
    }
}

/** Result cell: Athena serializes every column as a string or null. */
export interface AthenaCell {
    readonly VarCharValue?: string | undefined;
}

export interface AthenaRow {
    readonly Data?: AthenaCell[] | undefined;
}

/** Minimal port implemented by the AWS adapter; tests inject a fake. */
export interface AthenaQueryPort {
    start(query: string): Promise<string>;
    /**
     * Polls until the query leaves RUNNING/QUEUED. Resolves on SUCCEEDED,
     * throws AthenaError on FAILED, CANCELLED, or after a bounded number of
     * attempts: a hung query must not hang the HTTP request forever.
     */
    waitUntilFinished(queryExecutionId: string): Promise<void>;
    /** Named columns plus the data rows, header already dropped. */
    results(queryExecutionId: string): Promise<AthenaResult>;
}

/** Column labels paired with the row cells by position. */
export interface AthenaResult {
    readonly columns: readonly string[];
    readonly rows: readonly AthenaRow[];
}

export const ATHENA_CLIENT = Symbol("ATHENA_CLIENT");

const MAX_WAIT_ATTEMPTS = 60;
const WAIT_INTERVAL_MS = 1000;

@Injectable()
export class AwsAthenaQueryClient implements AthenaQueryPort {
    private readonly logger = new Logger(AwsAthenaQueryClient.name);
    private readonly client: AthenaClient | undefined;
    private readonly resultBucket: string | undefined;
    private readonly throwUnavailable: (
        operation: string,
        error: unknown,
    ) => never;

    public constructor(
        @Inject(BACKEND_CONFIGURATION) configuration: BackendConfiguration,
    ) {
        if (configuration.telemetryArchive === undefined) {
            this.client = undefined;
            this.resultBucket = undefined;
        } else {
            this.client = new AthenaClient({region: configuration.region});
            this.resultBucket = configuration.telemetryArchive.resultBucket;
        }
        this.throwUnavailable = createUnavailableThrower(
            this.logger,
            "Athena",
            (operation) => new AthenaError(
                `Telemetry archive is unavailable: Athena ${operation} failed.`,
            ),
        );
    }

    public async start(query: string): Promise<string> {
        const client = this.requireClient();
        try {
            const output = await client.send(
                new StartQueryExecutionCommand({
                    QueryString: query,
                    ResultConfiguration: {
                        OutputLocation: `s3://${this.resultBucket}/athena-results/`,
                    },
                }),
            );
            if (output.QueryExecutionId === undefined) {
                throw new Error("StartQueryExecution returned no execution id.");
            }
            return output.QueryExecutionId;
        } catch (error: unknown) {
            if (error instanceof AthenaError) {
                throw error;
            }
            this.throwUnavailable("StartQueryExecution", error);
        }
    }

    public async waitUntilFinished(
        queryExecutionId: string,
    ): Promise<void> {
        const client = this.requireClient();
        for (let attempt = 0; attempt < MAX_WAIT_ATTEMPTS; attempt += 1) {
            let state: string;
            let reason: string | undefined;
            try {
                const output = await client.send(
                    new GetQueryExecutionCommand({QueryExecutionId: queryExecutionId}),
                );
                state = output.QueryExecution?.Status?.State ?? "UNKNOWN";
                reason = output.QueryExecution?.Status?.StateChangeReason;
            } catch (error: unknown) {
                this.throwUnavailable("GetQueryExecution", error);
            }
            if (state === "SUCCEEDED") {
                return;
            }
            if (state === "FAILED" || state === "CANCELLED") {
                throw new AthenaError(
                    `Telemetry archive query ${state}: ${reason ?? "no reason reported."}`,
                );
            }
            await new Promise((resolve) => {
                setTimeout(resolve, WAIT_INTERVAL_MS);
            });
        }
        throw new AthenaError(
            "Telemetry archive query did not finish within "
                + `${MAX_WAIT_ATTEMPTS} attempts.`,
        );
    }

    public async results(queryExecutionId: string): Promise<AthenaResult> {
        const client = this.requireClient();
        const rows: AthenaRow[] = [];
        let columns: string[] = [];
        let nextToken: string | undefined;
        try {
            do {
                const output: GetQueryResultsOutput = await client.send(
                    new GetQueryResultsCommand({
                        QueryExecutionId: queryExecutionId,
                        NextToken: nextToken,
                    }),
                );
                const received = output.ResultSet?.Rows ?? [];
                if (nextToken === undefined) {
                    columns = (output.ResultSet?.ResultSetMetadata?.ColumnInfo ?? [])
                        .map((info) => info.Name ?? "");
                    // The first page starts with the header row: drop it.
                    if (received.length > 0 && columns.length > 0) {
                        received.shift();
                    }
                }
                rows.push(...received);
                nextToken = output.NextToken;
            } while (nextToken !== undefined);
        } catch (error: unknown) {
            this.throwUnavailable("GetQueryResults", error);
        }
        return {columns, rows};
    }

    /** Archive not configured: the service answers 503, not a crash. */
    private requireClient(): AthenaClient {
        if (this.client === undefined) {
            throw new AthenaError(
                "Telemetry archive is not configured: set TELEMETRY_ARCHIVE_DATABASE, "
                    + "TELEMETRY_ARCHIVE_TABLE and TELEMETRY_ARCHIVE_BUCKET.",
            );
        }
        return this.client;
    }
}

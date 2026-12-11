import {GetSecretValueCommand, SecretsManagerClient,} from "@aws-sdk/client-secrets-manager";
import {
    ConflictException,
    Inject,
    Injectable,
    Logger,
    OnModuleDestroy,
    OnModuleInit,
    ServiceUnavailableException,
} from "@nestjs/common";
import pg from "pg";

import {BACKEND_CONFIGURATION, BackendConfiguration,} from "../config/configuration";
import {
    DELETE_ONBOARD_SQL,
    INSERT_ONBOARD_SQL,
    isUniqueViolation,
    ONBOARD_TABLE_SQL,
    type OnboardDbRow,
    type OnboardRow,
    type OnboardSecret,
    parseOnboardSecret,
    SELECT_ONBOARD_SQL,
    toOnboardRow,
} from "../lib/onboard";
import type {OnboardStore} from "./onboard-store";

export interface PgQueryResultLike {
    readonly rows: unknown[];
    readonly rowCount: number | null;
}

export interface PgPoolLike {
    query(sql: string, values?: unknown[]): Promise<PgQueryResultLike>;
    end(): Promise<void>;
}

@Injectable()
export class PgOnboardStore implements OnboardStore, OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(PgOnboardStore.name);
    private pool: PgPoolLike | undefined;
    private ready: Promise<PgPoolLike> | undefined;
    private secret: Promise<OnboardSecret> | undefined;

    public constructor(
        @Inject(BACKEND_CONFIGURATION)
        private readonly configuration: BackendConfiguration,
    ) {
    }

    /**
     * Runs the migration at bootstrap. A failure only degrades the
     * onboard-list API: the rest of the application stays alive.
     */
    public async onModuleInit(): Promise<void> {
        try {
            await this.ensureReady();
        } catch (error: unknown) {
            const message =
                error instanceof Error ? error.message : "A non-error value was thrown.";
            this.logger.warn(`Onboard list startup degraded: ${message}`);
        }
    }

    public async onModuleDestroy(): Promise<void> {
        const pool = this.pool;
        this.pool = undefined;
        this.ready = undefined;
        if (pool === undefined) {
            return;
        }
        try {
            await pool.end();
        } catch (error: unknown) {
            const message =
                error instanceof Error ? error.message : "A non-error value was thrown.";
            this.logger.warn(`Onboard DB pool shutdown failed: ${message}`);
        }
    }

    public async insert(deviceId: string): Promise<OnboardRow> {
        const pool = await this.ensureReady();
        let result: PgQueryResultLike;
        try {
            result = await pool.query(INSERT_ONBOARD_SQL, [deviceId]);
        } catch (error: unknown) {
            if (isUniqueViolation(error)) {
                throw new ConflictException(
                    `Device "${deviceId}" is already on the onboard list.`,
                );
            }
            this.throwUnavailable("insert", error);
        }
        const raw = result.rows[0] as OnboardDbRow | undefined;
        if (raw === undefined) {
            this.throwUnavailable("insert", new Error("INSERT returned no row."));
        }
        return toOnboardRow(raw);
    }

    public async list(): Promise<OnboardRow[]> {
        const pool = await this.ensureReady();
        let result: PgQueryResultLike;
        try {
            result = await pool.query(SELECT_ONBOARD_SQL);
        } catch (error: unknown) {
            this.throwUnavailable("select", error);
        }
        return result.rows.map((row) => toOnboardRow(row as OnboardDbRow));
    }

    public async remove(deviceId: string): Promise<boolean> {
        const pool = await this.ensureReady();
        let result: PgQueryResultLike;
        try {
            result = await pool.query(DELETE_ONBOARD_SQL, [deviceId]);
        } catch (error: unknown) {
            this.throwUnavailable("delete", error);
        }
        return (result.rowCount ?? 0) > 0;
    }

    /** Fetches the secret once and caches it; a failure clears the cache so the next call retries. */
    protected async fetchSecret(secretArn: string): Promise<OnboardSecret> {
        this.secret ??= this.loadSecret(secretArn).catch((error: unknown) => {
            this.secret = undefined;
            throw error;
        });
        return this.secret;
    }

    protected createPool(secret: OnboardSecret): PgPoolLike {
        return new pg.Pool({
            user: secret.username,
            password: secret.password,
            host: secret.host,
            port: secret.port,
            database: secret.dbname,
            // RDS enforces TLS (rds.force_ssl=1 on Postgres 16 by default) and
            // rejects plaintext connections. In production verify the RDS CA.
            ssl: {rejectUnauthorized: false},
        });
    }

    private async loadSecret(secretArn: string): Promise<OnboardSecret> {
        const client = new SecretsManagerClient({region: this.configuration.region});
        const output = await client.send(
            new GetSecretValueCommand({SecretId: secretArn}),
        );
        const raw = output.SecretString;
        if (raw === undefined) {
            throw new Error("Onboard secret has no SecretString value.");
        }
        return parseOnboardSecret(raw);
    }

    private ensureReady(): Promise<PgPoolLike> {
        const pool = this.pool;
        if (pool !== undefined) {
            return Promise.resolve(pool);
        }
        this.ready ??= this.initialize();
        return this.ready.then(
            (initialized) => {
                this.pool = initialized;
                return initialized;
            },
            (error: unknown) => {
                this.ready = undefined;
                throw error;
            },
        );
    }

    private async initialize(): Promise<PgPoolLike> {
        const secretArn = this.configuration.onboardSecretArn;
        if (secretArn === undefined) {
            throw new ServiceUnavailableException(
                "Onboard list API is disabled: ONBOARD_DB_SECRET_ARN is not configured.",
            );
        }
        let pool: PgPoolLike;
        try {
            pool = this.createPool(await this.fetchSecret(secretArn));
            await pool.query(ONBOARD_TABLE_SQL);
        } catch (error: unknown) {
            this.throwUnavailable("initialization", error);
        }
        return pool;
    }

    private throwUnavailable(operation: string, error: unknown): never {
        const name = error instanceof Error ? error.name : "UnknownError";
        const message =
            error instanceof Error ? error.message : "A non-error value was thrown.";
        this.logger.error(`Onboard DB ${operation} failed (${name}): ${message}`);
        throw new ServiceUnavailableException(
            `Onboard list storage is unavailable: Postgres ${operation} failed.`,
        );
    }
}

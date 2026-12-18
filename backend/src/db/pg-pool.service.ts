import {GetSecretValueCommand, SecretsManagerClient,} from "@aws-sdk/client-secrets-manager";
import {
    Inject,
    Injectable,
    Logger,
    OnModuleDestroy,
    OnModuleInit,
} from "@nestjs/common";
import pg from "pg";

import {BACKEND_CONFIGURATION, BackendConfiguration,} from "../config/configuration";
import {createUnavailableThrower, errorMessage,} from "../lib/errors";
import {type OnboardSecret, parseOnboardSecret} from "../lib/onboard";

export const PG_POOL = Symbol("PG_POOL");

/** Postgres or Secrets Manager is unavailable: HTTP layer answers 503. */
export class PgPoolError extends Error {
    public readonly code = "PG_POOL_UNAVAILABLE";

    public constructor(message: string) {
        super(message);
        this.name = "PgPoolError";
    }
}

export interface PgQueryResultLike {
    readonly rows: unknown[];
    readonly rowCount: number | null;
}

export interface PgPoolLike {
    query(sql: string, values?: unknown[]): Promise<PgQueryResultLike>;
    end(): Promise<void>;
}

/**
 * Single shared connection pool for the onboard Postgres database, used by
 * the onboard-list store and the ownership store. Credentials come from
 * Secrets Manager (ONBOARD_DB_SECRET_ARN).
 */
@Injectable()
export class PgPoolService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(PgPoolService.name);
    private pool: PgPoolLike | undefined;
    private ready: Promise<PgPoolLike> | undefined;
    private secret: Promise<OnboardSecret> | undefined;
    private readonly throwUnavailable: (
        operation: string,
        error: unknown,
    ) => never;

    public constructor(
        @Inject(BACKEND_CONFIGURATION)
        private readonly configuration: BackendConfiguration,
    ) {
        this.throwUnavailable = createUnavailableThrower(
            this.logger,
            "Onboard DB",
            (operation) => new PgPoolError(
                `Onboard DB storage is unavailable: Postgres ${operation} failed.`,
            ),
        );
    }

    /** Warms the pool at bootstrap. A failure only degrades the DB-backed APIs. */
    public async onModuleInit(): Promise<void> {
        try {
            await this.getPool();
        } catch (error: unknown) {
            this.logger.warn(
                `Onboard DB pool startup degraded: ${errorMessage(error)}`,
            );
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
            this.logger.warn(
                `Onboard DB pool shutdown failed: ${errorMessage(error)}`,
            );
        }
    }

    public getPool(): Promise<PgPoolLike> {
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

    private async initialize(): Promise<PgPoolLike> {
        const secretArn = this.configuration.onboardSecretArn;
        if (secretArn === undefined) {
            throw new PgPoolError(
                "Onboard DB API is disabled: ONBOARD_DB_SECRET_ARN is not configured.",
            );
        }
        try {
            const pool = this.createPool(await this.fetchSecret(secretArn));
            await pool.query("SELECT 1");
            return pool;
        } catch (error: unknown) {
            if (error instanceof PgPoolError) {
                throw error;
            }
            this.throwUnavailable("initialization", error);
        }
    }
}

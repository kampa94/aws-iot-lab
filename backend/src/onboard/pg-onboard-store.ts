import {
    ConflictException,
    Inject,
    Injectable,
    Logger,
    OnModuleInit,
    ServiceUnavailableException,
} from "@nestjs/common";

import {PG_POOL, PgPoolService, PgQueryResultLike,} from "../db/pg-pool.service";
import {
    CLAIM_ONBOARD_SQL,
    DELETE_ONBOARD_SQL,
    INSERT_ONBOARD_SQL,
    isUniqueViolation,
    ONBOARD_OWNER_COLUMN_SQL,
    ONBOARD_TABLE_SQL,
    type OnboardDbRow,
    type OnboardRow,
    SELECT_ONBOARD_DEVICE_SQL,
    TAKEOVER_ONBOARD_SQL,
    toOnboardRow,
    UPSERT_DEVICE_OWNERSHIP_SQL,
    SELECT_ONBOARD_SQL,
} from "../lib/onboard";
import type {OnboardStore} from "./onboard-store";

@Injectable()
export class PgOnboardStore implements OnboardStore, OnModuleInit {
    private readonly logger = new Logger(PgOnboardStore.name);
    private migration: Promise<void> | undefined;

    public constructor(
        @Inject(PG_POOL) private readonly pgPool: PgPoolService,
    ) {
    }

    /**
     * Runs the onboard_list migration at bootstrap. A failure only
     * degrades the onboard-list API: the rest of the application stays alive.
     */
    public async onModuleInit(): Promise<void> {
        try {
            await this.ensureMigrated();
        } catch (error: unknown) {
            const message =
                error instanceof Error ? error.message : "A non-error value was thrown.";
            this.logger.warn(`Onboard list startup degraded: ${message}`);
        }
    }

    public async insert(
        deviceId: string,
        owner: string | null,
    ): Promise<OnboardRow> {
        const pool = await this.pgPool.getPool();
        await this.ensureMigrated();
        let result: PgQueryResultLike;
        try {
            result = await pool.query(INSERT_ONBOARD_SQL, [deviceId, owner]);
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
        const pool = await this.pgPool.getPool();
        await this.ensureMigrated();
        let result: PgQueryResultLike;
        try {
            result = await pool.query(SELECT_ONBOARD_SQL);
        } catch (error: unknown) {
            this.throwUnavailable("select", error);
        }
        return result.rows.map((row) => toOnboardRow(row as OnboardDbRow));
    }

    public async remove(deviceId: string): Promise<boolean> {
        const pool = await this.pgPool.getPool();
        await this.ensureMigrated();
        let result: PgQueryResultLike;
        try {
            result = await pool.query(DELETE_ONBOARD_SQL, [deviceId]);
        } catch (error: unknown) {
            this.throwUnavailable("delete", error);
        }
        return (result.rowCount ?? 0) > 0;
    }

    public async claim(
        deviceId: string,
        userSub: string,
    ): Promise<OnboardRow | undefined> {
        const pool = await this.pgPool.getPool();
        await this.ensureMigrated();
        let result: PgQueryResultLike;
        try {
            result = await pool.query(CLAIM_ONBOARD_SQL, [deviceId, userSub]);
        } catch (error: unknown) {
            this.throwUnavailable("claim", error);
        }
        const claimed = result.rows[0] as OnboardDbRow | undefined;
        if (claimed !== undefined) {
            return toOnboardRow(claimed);
        }
        let takeover: PgQueryResultLike;
        try {
            takeover = await pool.query(TAKEOVER_ONBOARD_SQL, [deviceId, userSub]);
        } catch (error: unknown) {
            this.throwUnavailable("claim", error);
        }
        const taken = takeover.rows[0] as OnboardDbRow | undefined;
        if (taken !== undefined) {
            return toOnboardRow(taken);
        }
        let existing: PgQueryResultLike;
        try {
            existing = await pool.query(SELECT_ONBOARD_DEVICE_SQL, [deviceId]);
        } catch (error: unknown) {
            this.throwUnavailable("select", error);
        }
        const raw = existing.rows[0] as OnboardDbRow | undefined;
        return raw === undefined ? undefined : toOnboardRow(raw);
    }

    public async linkOwnership(
        deviceId: string,
        userSub: string,
    ): Promise<void> {
        const pool = await this.pgPool.getPool();
        await this.ensureMigrated();
        try {
            await pool.query(UPSERT_DEVICE_OWNERSHIP_SQL, [deviceId, userSub]);
        } catch (error: unknown) {
            this.throwUnavailable("upsert", error);
        }
    }

    private ensureMigrated(): Promise<void> {
        this.migration ??= this.runMigration().catch((error: unknown) => {
            this.migration = undefined;
            throw error;
        });
        return this.migration;
    }

    private async runMigration(): Promise<void> {
        const pool = await this.pgPool.getPool();
        try {
            await pool.query(ONBOARD_TABLE_SQL);
            await pool.query(ONBOARD_OWNER_COLUMN_SQL);
        } catch (error: unknown) {
            this.throwUnavailable("migrate", error);
        }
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

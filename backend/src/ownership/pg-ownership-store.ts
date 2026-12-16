import {Inject, Injectable, Logger, ServiceUnavailableException,} from "@nestjs/common";

import {PG_POOL, PgPoolService,} from "../db/pg-pool.service";
import {DEVICE_OWNERSHIP_TABLE_SQL} from "../lib/onboard";
import {
    LIST_OWNED_DEVICES_SQL,
    type OwnershipStore,
    SELECT_OWNERSHIP_SQL,
    UPSERT_OWNERSHIP_SQL,
} from "./ownership-store";

@Injectable()
export class PgOwnershipStore implements OwnershipStore {
    private readonly logger = new Logger(PgOwnershipStore.name);
    private migration: Promise<void> | undefined;

    public constructor(
        @Inject(PG_POOL) private readonly pgPool: PgPoolService,
    ) {
    }

    public async getOwner(deviceId: string): Promise<string | undefined> {
        const pool = await this.pgPool.getPool();
        await this.ensureMigrated();
        let result;
        try {
            result = await pool.query(SELECT_OWNERSHIP_SQL, [deviceId]);
        } catch (error: unknown) {
            this.throwUnavailable("select", error);
        }
        const row = result.rows[0] as {user_sub?: string} | undefined;
        return row?.user_sub;
    }

    public async setOwner(deviceId: string, userSub: string): Promise<void> {
        const pool = await this.pgPool.getPool();
        await this.ensureMigrated();
        try {
            await pool.query(UPSERT_OWNERSHIP_SQL, [deviceId, userSub]);
        } catch (error: unknown) {
            this.throwUnavailable("upsert", error);
        }
    }

    public async listOwnedDevices(userSub: string): Promise<string[]> {
        const pool = await this.pgPool.getPool();
        await this.ensureMigrated();
        let result;
        try {
            result = await pool.query(LIST_OWNED_DEVICES_SQL, [userSub]);
        } catch (error: unknown) {
            this.throwUnavailable("select", error);
        }
        return result.rows.map((row) => (row as {device_id: string}).device_id);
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
            await pool.query(DEVICE_OWNERSHIP_TABLE_SQL);
        } catch (error: unknown) {
            this.throwUnavailable("migrate", error);
        }
    }

    private throwUnavailable(operation: string, error: unknown): never {
        const name = error instanceof Error ? error.name : "UnknownError";
        const message =
            error instanceof Error ? error.message : "A non-error value was thrown.";
        this.logger.error(`Ownership DB ${operation} failed (${name}): ${message}`);
        throw new ServiceUnavailableException(
            `Ownership storage is unavailable: Postgres ${operation} failed.`,
        );
    }
}

import {Inject, Injectable, Logger,} from "@nestjs/common";

import {
    PG_POOL,
    PgPoolError,
    PgPoolService,
    type PgPoolLike,
} from "../db/pg-pool.service";
import {createUnavailableThrower} from "../lib/errors";
import {
    DEVICE_OWNERSHIP_EVENTS_TABLE_SQL,
    DEVICE_OWNERSHIP_TABLE_SQL,
} from "../lib/onboard";
import {PgMigration} from "../lib/pg-migration";
import {
    LIST_OWNED_DEVICES_SQL,
    OwnershipStoreError,
    type OwnershipStore,
    SELECT_OWNERSHIP_SQL,
    UPSERT_OWNERSHIP_SQL,
} from "./ownership-store";

@Injectable()
export class PgOwnershipStore implements OwnershipStore {
    private readonly logger = new Logger(PgOwnershipStore.name);
    private readonly throwUnavailable: (
        operation: string,
        error: unknown,
    ) => never;
    private readonly migration: PgMigration;

    public constructor(
        @Inject(PG_POOL) private readonly pgPool: PgPoolService,
    ) {
        this.throwUnavailable = createUnavailableThrower(
            this.logger,
            "Ownership DB",
            (operation) => new OwnershipStoreError(
                `Ownership storage is unavailable: Postgres ${operation} failed.`,
            ),
        );
        this.migration = new PgMigration(
            this.pgPool,
            [DEVICE_OWNERSHIP_TABLE_SQL, DEVICE_OWNERSHIP_EVENTS_TABLE_SQL],
            (operation, error) => this.throwUnavailable(operation, error),
        );
    }

    public async getOwner(deviceId: string): Promise<string | undefined> {
        const pool = await this.connect();
        await this.migration.ensure();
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
        const pool = await this.connect();
        await this.migration.ensure();
        try {
            await pool.query(UPSERT_OWNERSHIP_SQL, [deviceId, userSub]);
        } catch (error: unknown) {
            this.throwUnavailable("upsert", error);
        }
    }

    public async listOwnedDevices(userSub: string): Promise<string[]> {
        const pool = await this.connect();
        await this.migration.ensure();
        let result;
        try {
            result = await pool.query(LIST_OWNED_DEVICES_SQL, [userSub]);
        } catch (error: unknown) {
            this.throwUnavailable("select", error);
        }
        return result.rows.map((row) => (row as {device_id: string}).device_id);
    }

    private async connect(): Promise<PgPoolLike> {
        try {
            return await this.pgPool.getPool();
        } catch (error: unknown) {
            if (error instanceof PgPoolError) {
                throw new OwnershipStoreError(error.message);
            }
            throw error;
        }
    }
}

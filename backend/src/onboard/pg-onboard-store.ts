import {
    Inject,
    Injectable,
    Logger,
    OnModuleInit,
} from "@nestjs/common";

import {
    PG_POOL,
    PgPoolError,
    PgPoolService,
    PgQueryResultLike,
    type PgPoolLike,
} from "../db/pg-pool.service";
import {createUnavailableThrower, errorMessage,} from "../lib/errors";
import {
    CLAIM_ONBOARD_SQL,
    DELETE_ONBOARD_SQL,
    DEVICE_OWNERSHIP_EVENTS_TABLE_SQL,
    INSERT_ONBOARD_SQL,
    isUniqueViolation,
    ONBOARD_OWNER_COLUMN_SQL,
    ONBOARD_TABLE_SQL,
    type OnboardDbRow,
    type OnboardRow,
    RELEASE_CLAIMED_ONBOARD_SQL,
    RELEASE_PENDING_ONBOARD_SQL,
    SELECT_ONBOARD_DEVICE_SQL,
    TAKEOVER_ONBOARD_SQL,
    toOnboardRow,
    UPSERT_DEVICE_OWNERSHIP_SQL,
    SELECT_ONBOARD_SQL,
} from "../lib/onboard";
import {PgMigration} from "../lib/pg-migration";
import {
    OnboardConflictError,
    OnboardStoreError,
    type OnboardStore,
} from "./onboard-store";

@Injectable()
export class PgOnboardStore implements OnboardStore, OnModuleInit {
    private readonly logger = new Logger(PgOnboardStore.name);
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
            "Onboard DB",
            (operation) => new OnboardStoreError(
                `Onboard list storage is unavailable: Postgres ${operation} failed.`,
            ),
        );
        this.migration = new PgMigration(
            this.pgPool,
            [
                ONBOARD_TABLE_SQL,
                ONBOARD_OWNER_COLUMN_SQL,
                DEVICE_OWNERSHIP_EVENTS_TABLE_SQL,
            ],
            (operation, error) => this.throwUnavailable(operation, error),
        );
    }

    /**
     * Runs the onboard_list migration at bootstrap. A failure only
     * degrades the onboard-list API: the rest of the application stays alive.
     */
    public async onModuleInit(): Promise<void> {
        try {
            await this.migration.ensure();
        } catch (error: unknown) {
            this.logger.warn(`Onboard list startup degraded: ${errorMessage(error)}`);
        }
    }

    public async insert(
        deviceId: string,
        owner: string | null,
    ): Promise<OnboardRow> {
        const pool = await this.connect();
        await this.migration.ensure();
        let result: PgQueryResultLike;
        try {
            result = await pool.query(INSERT_ONBOARD_SQL, [deviceId, owner]);
        } catch (error: unknown) {
            if (isUniqueViolation(error)) {
                throw new OnboardConflictError(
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
        const pool = await this.connect();
        await this.migration.ensure();
        let result: PgQueryResultLike;
        try {
            result = await pool.query(SELECT_ONBOARD_SQL);
        } catch (error: unknown) {
            this.throwUnavailable("select", error);
        }
        return result.rows.map((row) => toOnboardRow(row as OnboardDbRow));
    }

    public async get(deviceId: string): Promise<OnboardRow | undefined> {
        const pool = await this.connect();
        await this.migration.ensure();
        let result: PgQueryResultLike;
        try {
            result = await pool.query(SELECT_ONBOARD_DEVICE_SQL, [deviceId]);
        } catch (error: unknown) {
            this.throwUnavailable("select", error);
        }
        const raw = result.rows[0] as OnboardDbRow | undefined;
        return raw === undefined ? undefined : toOnboardRow(raw);
    }

    public async remove(deviceId: string): Promise<boolean> {
        const pool = await this.connect();
        await this.migration.ensure();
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
        const pool = await this.connect();
        await this.migration.ensure();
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

    public async release(
        deviceId: string,
        expectedOwner: string,
        status: OnboardRow["status"],
    ): Promise<OnboardRow | undefined> {
        const pool = await this.connect();
        await this.migration.ensure();
        const sql = status === "claimed"
            ? RELEASE_CLAIMED_ONBOARD_SQL
            : RELEASE_PENDING_ONBOARD_SQL;
        let result: PgQueryResultLike;
        try {
            result = await pool.query(sql, [deviceId, expectedOwner]);
        } catch (error: unknown) {
            this.throwUnavailable("release", error);
        }
        const raw = result.rows[0] as OnboardDbRow | undefined;
        return raw === undefined ? undefined : toOnboardRow(raw);
    }

    public async linkOwnership(
        deviceId: string,
        userSub: string,
    ): Promise<void> {
        const pool = await this.connect();
        await this.migration.ensure();
        try {
            await pool.query(UPSERT_DEVICE_OWNERSHIP_SQL, [deviceId, userSub]);
        } catch (error: unknown) {
            this.throwUnavailable("upsert", error);
        }
    }

    private async connect(): Promise<PgPoolLike> {
        try {
            return await this.pgPool.getPool();
        } catch (error: unknown) {
            if (error instanceof PgPoolError) {
                throw new OnboardStoreError(error.message);
            }
            throw error;
        }
    }
}

import type {PgPoolService} from "../db/pg-pool.service";

/**
 * Idempotent one-time migration: the first call runs the statements once and
 * caches the promise; a failure clears the cache so the next call retries.
 */
export class PgMigration {
    private migration: Promise<void> | undefined;

    public constructor(
        private readonly pgPool: PgPoolService,
        private readonly statements: readonly string[],
        private readonly onFailure: (operation: string, error: unknown) => never,
    ) {
    }

    public ensure(): Promise<void> {
        this.migration ??= this.run().catch((error: unknown) => {
            this.migration = undefined;
            throw error;
        });
        return this.migration;
    }

    private async run(): Promise<void> {
        const pool = await this.pgPool.getPool();
        try {
            for (const statement of this.statements) {
                await pool.query(statement);
            }
        } catch (error: unknown) {
            this.onFailure("migrate", error);
        }
    }
}

import {Global, Module} from "@nestjs/common";

import {PG_POOL, PgPoolService,} from "./pg-pool.service";

/**
 * Shares the onboard Postgres pool with every store. PgPoolService
 * resolves BACKEND_CONFIGURATION from the global DynamoModule export.
 */
@Global()
@Module({
    providers: [{provide: PG_POOL, useClass: PgPoolService}],
    exports: [PG_POOL],
})
export class PgModule {
}

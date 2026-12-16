import {Global, Module} from "@nestjs/common";

import {DeviceOwnershipGuard} from "./ownership.guard";
import {OWNERSHIP_STORE} from "./ownership-store";
import {PgOwnershipStore} from "./pg-ownership-store";
import {OwnershipService} from "./ownership.service";

/** PgOwnershipStore resolves PG_POOL from the global PgModule. */
@Global()
@Module({
    providers: [
        {provide: OWNERSHIP_STORE, useClass: PgOwnershipStore},
        OwnershipService,
        DeviceOwnershipGuard,
    ],
    exports: [OwnershipService, DeviceOwnershipGuard],
})
export class OwnershipModule {
}

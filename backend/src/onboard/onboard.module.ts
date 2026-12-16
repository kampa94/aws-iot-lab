import {Module} from "@nestjs/common";

import {OnboardController} from "./onboard.controller";
import {ONBOARD_STORE} from "./onboard-store";
import {PgOnboardStore} from "./pg-onboard-store";
import {OnboardService} from "./onboard.service";

/**
 * PgOnboardStore resolves PG_POOL from the global PgModule; JwtAuthGuard,
 * RolesGuard and AuthService come from the global AuthModule.
 */
@Module({
    controllers: [OnboardController],
    providers: [
        {provide: ONBOARD_STORE, useClass: PgOnboardStore},
        OnboardService,
    ],
    exports: [OnboardService],
})
export class OnboardModule {
}

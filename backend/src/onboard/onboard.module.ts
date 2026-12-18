import {Module} from "@nestjs/common";

import {OnboardController} from "./onboard.controller";
import {ONBOARD_STORE} from "./onboard-store";
import {PgOnboardStore} from "./pg-onboard-store";
import {OnboardService} from "./onboard.service";
import {ReleaseService} from "./release.service";

/**
 * PgOnboardStore resolves PG_POOL from the global PgModule; JwtAuthGuard,
 * RolesGuard and AuthService come from the global AuthModule. ReleaseService
 * resolves SHADOW_DATA_CLIENT from the global ShadowModule.
 */
@Module({
    controllers: [OnboardController],
    providers: [
        {provide: ONBOARD_STORE, useClass: PgOnboardStore},
        OnboardService,
        ReleaseService,
    ],
    exports: [OnboardService, ReleaseService],
})
export class OnboardModule {
}

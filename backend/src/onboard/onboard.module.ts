import {DynamicModule, Module} from "@nestjs/common";

import type {BackendConfiguration} from "../config/configuration";
import {BACKEND_CONFIGURATION} from "../config/configuration";
import {AdminKeyGuard} from "./admin-key.guard";
import {OnboardController} from "./onboard.controller";
import {ONBOARD_STORE} from "./onboard-store";
import {PgOnboardStore} from "./pg-onboard-store";
import {OnboardService} from "./onboard.service";

@Module({})
export class OnboardModule {
    public static forRoot(configuration: BackendConfiguration): DynamicModule {
        return {
            module: OnboardModule,
            controllers: [OnboardController],
            providers: [
                {provide: BACKEND_CONFIGURATION, useValue: configuration},
                {provide: ONBOARD_STORE, useClass: PgOnboardStore},
                OnboardService,
                AdminKeyGuard,
            ],
        };
    }
}

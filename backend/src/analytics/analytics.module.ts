import {DynamicModule, Module} from "@nestjs/common";

import type {BackendConfiguration} from "../config/configuration";
import {BACKEND_CONFIGURATION} from "../config/configuration";
import {AnalyticsController} from "./analytics.controller";
import {AnalyticsService} from "./analytics.service";
import {ATHENA_CLIENT, AwsAthenaQueryClient} from "./athena-client";

@Module({})
export class AnalyticsModule {
    public static forRoot(configuration: BackendConfiguration): DynamicModule {
        return {
            module: AnalyticsModule,
            controllers: [AnalyticsController],
            providers: [
                {provide: BACKEND_CONFIGURATION, useValue: configuration},
                {provide: ATHENA_CLIENT, useClass: AwsAthenaQueryClient},
                AnalyticsService,
            ],
        };
    }
}

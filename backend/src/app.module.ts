import {DynamicModule, Module} from "@nestjs/common";

import type {BackendConfiguration} from "./config/configuration";
import {AnalyticsModule} from "./analytics/analytics.module";
import {AuthModule} from "./auth/auth.module";
import {PgModule} from "./db/pg-pool.module";
import {DevicesModule} from "./devices/devices.module";
import {DynamoModule} from "./dynamo/dynamo.module";
import {HealthModule} from "./health/health.module";
import {OnboardModule} from "./onboard/onboard.module";
import {OwnershipModule} from "./ownership/ownership.module";
import {ShadowModule} from "./shadow/shadow.module";
import {TelemetryModule} from "./telemetry/telemetry.module";

@Module({})
export class AppModule {
    public static forRoot(configuration: BackendConfiguration): DynamicModule {
        return {
            module: AppModule,
            imports: [
                DynamoModule.forRoot(configuration),
                AuthModule,
                PgModule,
                OwnershipModule,
                HealthModule,
                OnboardModule,
                ShadowModule.forRoot(configuration),
                DevicesModule,
                TelemetryModule,
                AnalyticsModule.forRoot(configuration),
            ],
        };
    }
}

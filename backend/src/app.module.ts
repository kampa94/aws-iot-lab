import {DynamicModule, Module} from "@nestjs/common";

import type {BackendConfiguration} from "./config/configuration";
import {AuthModule} from "./auth/auth.module";
import {DevicesModule} from "./devices/devices.module";
import {DynamoModule} from "./dynamo/dynamo.module";
import {HealthModule} from "./health/health.module";
import {OnboardModule} from "./onboard/onboard.module";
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
                HealthModule,
                OnboardModule.forRoot(configuration),
                ShadowModule.forRoot(configuration),
                DevicesModule,
                TelemetryModule,
            ],
        };
    }
}

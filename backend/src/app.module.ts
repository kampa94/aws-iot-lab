import {DynamicModule, Module} from "@nestjs/common";

import type {BackendConfiguration} from "./config/configuration";
import {DynamoModule} from "./dynamo/dynamo.module";
import {HealthModule} from "./health/health.module";
import {OnboardModule} from "./onboard/onboard.module";
import {TelemetryModule} from "./telemetry/telemetry.module";

@Module({})
export class AppModule {
    public static forRoot(configuration: BackendConfiguration): DynamicModule {
        return {
            module: AppModule,
            imports: [
                DynamoModule.forRoot(configuration),
                HealthModule,
                OnboardModule.forRoot(configuration),
                TelemetryModule,
            ],
        };
    }
}

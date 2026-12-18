import {DynamicModule, Global, Module} from "@nestjs/common";

import type {BackendConfiguration} from "../config/configuration";
import {BACKEND_CONFIGURATION} from "../config/configuration";
import {
    AwsShadowDataClient,
    SHADOW_DATA_CLIENT,
} from "./shadow-data.client";
import {ShadowController} from "./shadow.controller";
import {ShadowService} from "./shadow.service";

@Global()
@Module({})
export class ShadowModule {
    public static forRoot(configuration: BackendConfiguration): DynamicModule {
        return {
            module: ShadowModule,
            controllers: [ShadowController],
            providers: [
                {provide: BACKEND_CONFIGURATION, useValue: configuration},
                {provide: SHADOW_DATA_CLIENT, useClass: AwsShadowDataClient},
                ShadowService,
            ],
            exports: [SHADOW_DATA_CLIENT],
        };
    }
}

import {DynamicModule, Global, Module} from "@nestjs/common";

import {BACKEND_CONFIGURATION, BackendConfiguration,} from "../config/configuration";
import {DynamoService} from "./dynamo.service";

@Global()
@Module({})
export class DynamoModule {
    public static forRoot(configuration: BackendConfiguration): DynamicModule {
        return {
            module: DynamoModule,
            providers: [
                {provide: BACKEND_CONFIGURATION, useValue: configuration},
                DynamoService,
            ],
            exports: [BACKEND_CONFIGURATION, DynamoService],
        };
    }
}

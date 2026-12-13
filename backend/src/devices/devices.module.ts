import {Module} from "@nestjs/common";

import {DEVICES_CLIENT, IotDevicesClient} from "./devices.client";
import {DevicesController} from "./devices.controller";
import {DevicesService} from "./devices.service";

/**
 * BACKEND_CONFIGURATION comes from the global DynamoModule and
 * AdminKeyGuard from the global AuthModule.
 */
@Module({
    controllers: [DevicesController],
    providers: [
        {provide: DEVICES_CLIENT, useClass: IotDevicesClient},
        DevicesService,
    ],
})
export class DevicesModule {
}

import {Module} from "@nestjs/common";

import {DEVICES_CLIENT, IotDevicesClient} from "./devices.client";
import {DevicesController} from "./devices.controller";
import {DevicesService} from "./devices.service";

/**
 * JwtAuthGuard and OwnershipService come from the global AuthModule
 * and OwnershipModule.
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

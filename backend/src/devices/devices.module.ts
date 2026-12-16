import {Module} from "@nestjs/common";

import {OnboardModule} from "../onboard/onboard.module";
import {DEVICES_CLIENT, IotDevicesClient} from "./devices.client";
import {DevicesController} from "./devices.controller";
import {DevicesService} from "./devices.service";

/**
 * JwtAuthGuard and OwnershipService come from the global AuthModule
 * and OwnershipModule.
 */
@Module({
    imports: [OnboardModule],
    controllers: [DevicesController],
    providers: [
        {provide: DEVICES_CLIENT, useClass: IotDevicesClient},
        DevicesService,
    ],
})
export class DevicesModule {
}

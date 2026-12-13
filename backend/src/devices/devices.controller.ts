import {Controller, Get, UseGuards} from "@nestjs/common";

import {AdminKeyGuard} from "../auth/admin-key.guard";
import {type DeviceList, DevicesService} from "./devices.service";

@Controller("devices")
@UseGuards(AdminKeyGuard)
export class DevicesController {
    public constructor(private readonly devices: DevicesService) {
    }

    @Get()
    public list(): Promise<DeviceList> {
        return this.devices.list();
    }
}

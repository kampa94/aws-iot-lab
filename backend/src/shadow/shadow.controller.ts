import {Body, Controller, Get, Param, Put, UseGuards} from "@nestjs/common";

import {JwtAuthGuard} from "../auth/jwt-auth.guard";
import {DeviceOwnershipGuard} from "../ownership/ownership.guard";
import type {ShadowView} from "./shadow-data.client";
import {ShadowService} from "./shadow.service";

@Controller("devices")
@UseGuards(JwtAuthGuard, DeviceOwnershipGuard)
export class ShadowController {
    public constructor(private readonly shadow: ShadowService) {
    }

    @Get(":deviceId/shadow")
    public get(@Param("deviceId") deviceId: unknown): Promise<ShadowView> {
        return this.shadow.shadow(deviceId);
    }

    @Put(":deviceId/shadow/desired")
    public setDesired(
        @Param("deviceId") deviceId: unknown,
        @Body() desired: unknown,
    ): Promise<ShadowView> {
        return this.shadow.updateDesired(deviceId, desired);
    }
}

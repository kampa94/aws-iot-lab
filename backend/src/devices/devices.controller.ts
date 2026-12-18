import {
    Body,
    Controller,
    Get,
    HttpCode,
    HttpStatus,
    Param,
    Post,
    Put,
    UseGuards,
} from "@nestjs/common";

import {AuthService} from "../auth/auth.service";
import {CurrentUser} from "../auth/current-user.decorator";
import {JwtAuthGuard} from "../auth/jwt-auth.guard";
import type {AuthUser} from "../auth/request-user";
import {Roles} from "../auth/roles.decorator";
import {RolesGuard} from "../auth/roles.guard";
import type {OnboardRow} from "../lib/onboard";
import {OnboardService} from "../onboard/onboard.service";
import {ReleaseService} from "../onboard/release.service";
import type {DeviceOwner} from "../ownership/ownership.service";
import {OwnershipService} from "../ownership/ownership.service";
import {type DeviceList, DevicesService} from "./devices.service";

@Controller("devices")
@UseGuards(JwtAuthGuard)
export class DevicesController {
    public constructor(
        private readonly devices: DevicesService,
        private readonly ownership: OwnershipService,
        private readonly auth: AuthService,
        private readonly onboard: OnboardService,
        private readonly releaseService: ReleaseService,
    ) {
    }

    /** Admins list every thing; users only the devices they own. */
    @Get()
    public list(@CurrentUser() user: AuthUser): Promise<DeviceList> {
        return this.devices.list(user);
    }

    /** Admins assign or reassign a device to the Cognito user with the given email. */
    @Put(":deviceId/owner")
    @Roles("admins")
    @UseGuards(RolesGuard)
    public async setOwner(
        @Param("deviceId") deviceId: unknown,
        @Body("email") email: unknown,
    ): Promise<DeviceOwner> {
        const ownerSub = await this.auth.getUserSubByEmail(email);
        return this.ownership.setOwner(deviceId, ownerSub);
    }

    /** Users reserve a pending onboard-list row for themselves. */
    @Post(":deviceId/claim")
    @Roles("users")
    @UseGuards(RolesGuard)
    public claim(
        @Param("deviceId") deviceId: unknown,
        @CurrentUser() user: AuthUser,
    ): Promise<OnboardRow> {
        return this.onboard.claimForUser(deviceId, user.sub);
    }

    /** Releases a claimed machine or a pending reservation; always answers 200 on success. */
    @Post(":deviceId/release")
    @HttpCode(HttpStatus.OK)
    public release(
        @Param("deviceId") deviceId: unknown,
        @CurrentUser() user: AuthUser,
    ): Promise<OnboardRow> {
        return this.releaseService.release(deviceId, user);
    }
}

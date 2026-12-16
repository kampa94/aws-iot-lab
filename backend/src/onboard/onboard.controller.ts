import {
    Body,
    Controller,
    Delete,
    Get,
    HttpCode,
    HttpStatus,
    Param,
    Post,
    UseGuards,
} from "@nestjs/common";

import {AuthService} from "../auth/auth.service";
import {JwtAuthGuard} from "../auth/jwt-auth.guard";
import {Roles} from "../auth/roles.decorator";
import {RolesGuard} from "../auth/roles.guard";
import type {OnboardRow} from "../lib/onboard";
import {OnboardService} from "./onboard.service";

/** Admin-only CRUD on the provisioning allow-list. */
@Controller("onboard-list")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("admins")
export class OnboardController {
    public constructor(
        private readonly onboard: OnboardService,
        private readonly auth: AuthService,
    ) {
    }

    /**
     * The optional owner is an email: it is resolved to the Cognito sub
     * before saving, so onboard_list.owner stores the sub that the
     * provisioning hook copies into device_ownership.
     */
    @Post()
    public async create(
        @Body("deviceId") deviceId: unknown,
        @Body("owner") owner: unknown,
    ): Promise<OnboardRow> {
        const ownerSub =
            owner === undefined || owner === null
                ? null
                : await this.auth.getUserSubByEmail(owner);
        return this.onboard.create(deviceId, ownerSub);
    }

    @Get()
    public list(): Promise<{ items: OnboardRow[] }> {
        return this.onboard.list();
    }

    @Delete(":deviceId")
    @HttpCode(HttpStatus.NO_CONTENT)
    public remove(@Param("deviceId") deviceId: unknown): Promise<void> {
        return this.onboard.remove(deviceId);
    }
}

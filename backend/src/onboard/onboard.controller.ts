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

import {AdminKeyGuard} from "../auth/admin-key.guard";
import type {OnboardRow} from "../lib/onboard";
import {OnboardService} from "./onboard.service";

@Controller("onboard-list")
@UseGuards(AdminKeyGuard)
export class OnboardController {
    public constructor(private readonly onboard: OnboardService) {
    }

    @Post()
    public create(@Body("deviceId") deviceId: unknown): Promise<OnboardRow> {
        return this.onboard.create(deviceId);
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

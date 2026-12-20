import {Controller, Get, Param, Query, UseGuards} from "@nestjs/common";

import {JwtAuthGuard} from "../auth/jwt-auth.guard";
import {DeviceOwnershipGuard} from "../ownership/ownership.guard";
import type {TelemetryBucket} from "../lib/aggregate";
import {AnalyticsService} from "./analytics.service";

@Controller("devices")
@UseGuards(JwtAuthGuard, DeviceOwnershipGuard)
export class AnalyticsController {
    public constructor(private readonly analytics: AnalyticsService) {
    }

    @Get(":deviceId/telemetry/archive")
    public archive(
        @Param("deviceId") deviceId: unknown,
        @Query("from") from: unknown,
        @Query("to") to: unknown,
        @Query("bucket") bucket: unknown,
    ): Promise<{ buckets: TelemetryBucket[] }> {
        return this.analytics.archiveAggregate(deviceId, from, to, bucket);
    }
}

import {Controller, Get, Param, Query, UseGuards} from "@nestjs/common";

import {JwtAuthGuard} from "../auth/jwt-auth.guard";
import {DeviceOwnershipGuard} from "../ownership/ownership.guard";
import type {TelemetryBucket} from "../lib/aggregate";
import type {MaintenanceStatus} from "../lib/maintenance";
import type {TelemetryItem} from "../lib/query-params";
import {TelemetryService} from "./telemetry.service";

@Controller("devices")
@UseGuards(JwtAuthGuard, DeviceOwnershipGuard)
export class TelemetryController {
    public constructor(private readonly telemetry: TelemetryService) {
    }

    @Get(":deviceId/latest")
    public latest(
        @Param("deviceId") deviceId: unknown,
    ): Promise<TelemetryItem> {
        return this.telemetry.latest(deviceId);
    }

    @Get(":deviceId/telemetry")
    public telemetryWindow(
        @Param("deviceId") deviceId: unknown,
        @Query("from") from: unknown,
        @Query("to") to: unknown,
        @Query("limit") limit: unknown,
    ): Promise<{ items: TelemetryItem[] }> {
        return this.telemetry.telemetryWindow(deviceId, from, to, limit);
    }

    @Get(":deviceId/telemetry/aggregate")
    public aggregate(
        @Param("deviceId") deviceId: unknown,
        @Query("from") from: unknown,
        @Query("to") to: unknown,
        @Query("bucket") bucket: unknown,
    ): Promise<{ buckets: TelemetryBucket[] }> {
        return this.telemetry.aggregate(deviceId, from, to, bucket);
    }

    @Get(":deviceId/maintenance")
    public maintenance(
        @Param("deviceId") deviceId: unknown,
    ): Promise<MaintenanceStatus> {
        return this.telemetry.maintenance(deviceId);
    }
}

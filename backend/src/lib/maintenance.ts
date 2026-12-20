import type {TelemetryItem} from "./query-params";

/** Warning reason codes published by the device inside its telemetry. */
export const MAINTENANCE_WARNINGS = [
    "descale_due",
    "boiler_service_due",
] as const;

export type MaintenanceWarning = (typeof MAINTENANCE_WARNINGS)[number];

/** Lifecycle counters of a machine, normalized from a telemetry item. */
export interface MaintenanceCounters {
    readonly espressosBrewed: number;
    readonly boilerOnMs: number;
    readonly waterPumpedMlTotal: number;
    readonly brewsSinceDescale: number;
}

/** Maintenance view returned by the backend. */
export interface MaintenanceStatus {
    readonly deviceId: string;
    readonly asOf: string;
    readonly counters: MaintenanceCounters;
    readonly warnings: readonly MaintenanceWarning[];
}

const COUNTERS = [
    "espressosBrewed",
    "boilerOnMs",
    "waterPumpedMlTotal",
    "brewsSinceDescale",
] as const;

/**
 * Normalizes the maintenance fields of a telemetry item. Items written before
 * the counters existed (or by a malformed publish) default to zero and to an
 * empty warning list: reading history must not fail on old data.
 */
export function parseMaintenance(
    deviceId: string,
    item: TelemetryItem,
): MaintenanceStatus {
    const counters: Record<string, number> = {};
    for (const field of COUNTERS) {
        const value = item[field];
        counters[field] = typeof value === "number"
            && Number.isFinite(value)
            && value >= 0
            ? value
            : 0;
    }

    const rawWarnings = item.warnings;
    const warnings: MaintenanceWarning[] = [];
    if (Array.isArray(rawWarnings)) {
        for (const warning of rawWarnings) {
            if (
                (MAINTENANCE_WARNINGS as readonly string[]).includes(
                    warning as string,
                )
            ) {
                warnings.push(warning as MaintenanceWarning);
            }
        }
    }

    const asOf = typeof item.timestamp === "string" ? item.timestamp : "";
    return {
        deviceId,
        asOf,
        counters: {
            espressosBrewed: counters.espressosBrewed as number,
            boilerOnMs: counters.boilerOnMs as number,
            waterPumpedMlTotal: counters.waterPumpedMlTotal as number,
            brewsSinceDescale: counters.brewsSinceDescale as number,
        },
        warnings,
    };
}

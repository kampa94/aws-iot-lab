import type { CoffeeMachineState, MaintenanceWarning } from "../domain/coffee-machine";

export type TelemetryEvent =
  | "status"
  | "power_on"
  | "power_off"
  | "brew_completed"
  | "water_refilled"
  | "coffee_refilled"
  | "factory_reset"
  | "periodic"
  | "maintenance_warning"
  | "descale_completed";

/** JSON DTO published by handlers and the periodic simulation. */
export interface Telemetry {
  readonly timestamp: string;
  readonly event: TelemetryEvent;
  readonly state: CoffeeMachineState;
  readonly waterMl: number;
  readonly coffeeG: number;
  readonly temperatureC: number;
  readonly espressosBrewed: number;
  /** Cumulative boiler-on time in ms; lifetime counter. */
  readonly boilerOnMs: number;
  /** Cumulative water pumped through brews in ml; lifetime counter. */
  readonly waterPumpedMlTotal: number;
  /** Brews completed since the last descale. */
  readonly brewsSinceDescale: number;
  /** Warning reasons active when this telemetry was produced. */
  readonly warnings: readonly MaintenanceWarning[];
}

/** Minimal port: domain and service do not know the destination. */
export interface TelemetryPublisher {
  publish(telemetry: Readonly<Telemetry>): void;
}

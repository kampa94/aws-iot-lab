import type { CoffeeMachineState } from "../domain/coffee-machine";

export type TelemetryEvent =
  | "status"
  | "power_on"
  | "power_off"
  | "brew_completed"
  | "water_refilled"
  | "coffee_refilled"
  | "periodic";

/** JSON DTO published by handlers and the periodic simulation. */
export interface Telemetry {
  readonly deviceId: string;
  readonly timestamp: string;
  readonly event: TelemetryEvent;
  readonly state: CoffeeMachineState;
  readonly waterMl: number;
  readonly coffeeG: number;
  readonly temperatureC: number;
  readonly espressosBrewed: number;
}

/** Minimal port: domain and service do not know the destination. */
export interface TelemetryPublisher {
  publish(telemetry: Readonly<Telemetry>): void;
}

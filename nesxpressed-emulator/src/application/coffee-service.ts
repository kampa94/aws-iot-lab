import type { Clock } from "../clock";
import { DomainError } from "../domain/errors";
import type { MachineSnapshot } from "../domain/coffee-machine";
import { CoffeeMachine } from "../domain/coffee-machine";
import type {
  Telemetry,
  TelemetryEvent,
  TelemetryPublisher,
} from "../telemetry/telemetry";

/** Validated options for the `brew` command. */
export interface BrewOptions {
  readonly beverage: "espresso";
}

/** Validated options for refill commands. */
export interface RefillOptions {
  readonly amount: number;
}

/** Application handlers invoked after successful command parsing. */
export interface CliHandler {
  status(): void | Promise<void>;
  powerOn(): void | Promise<void>;
  powerOff(): void | Promise<void>;
  brew(options: BrewOptions): void | Promise<void>;
  refillWater(options: RefillOptions): void | Promise<void>;
  refillCoffee(options: RefillOptions): void | Promise<void>;
}

/**
 * Application orchestration shared by the one-shot CLI and the REPL.
 * Handlers always publish the DTO for the state actually reached.
 */
export class CoffeeService implements CliHandler {
  private readonly machine: CoffeeMachine;
  private readonly publisher: TelemetryPublisher;
  private readonly clock: Clock;

  public constructor(
    machine: CoffeeMachine,
    publisher: TelemetryPublisher,
    clock: Clock,
  ) {
    this.machine = machine;
    this.publisher = publisher;
    this.clock = clock;
  }

  public status(): void {
    this.publish("status");
  }

  public powerOn(): void {
    this.machine.powerOn();
    this.publish("power_on");
  }

  public powerOff(): void {
    this.machine.powerOff();
    this.publish("power_off");
  }

  /**
   * Runs the whole cycle without real waits. Heating and recipe duration are
   * converted into deterministic domain ticks.
   */
  public brew(_options?: BrewOptions): void {
    const configuration = this.machine.configuration;
    if (this.machine.snapshot().state === "off") {
      this.machine.powerOn();
    }

    const beforeCycle = this.machine.snapshot();
    if (beforeCycle.state === "heating") {
      const temperatureDifference =
        configuration.targetTemperatureC - beforeCycle.temperatureC;
      const milliseconds =
        Math.ceil(
          (temperatureDifference / configuration.heatingRateCPerSecond) * 1000,
        ) + 1;
      this.machine.advance(milliseconds);
    }

    this.machine.brew();
    this.machine.advance(configuration.recipe.durationMs);
    const finalSnapshot = this.machine.snapshot();
    if (finalSnapshot.state !== "ready") {
      throw new DomainError(
        "MACHINE_NOT_READY",
        "Deterministic cycle did not complete brewing.",
      );
    }
    this.publish("brew_completed");
  }

  public refillWater(options: RefillOptions): void {
    this.machine.refillWater(options.amount);
    this.publish("water_refilled");
  }

  public refillCoffee(options: RefillOptions): void {
    this.machine.refillCoffee(options.amount);
    this.publish("coffee_refilled");
  }

  /** Tick used by the interactive adapter timer. */
  public advance(milliseconds: number): void {
    this.machine.advance(milliseconds);
  }

  /** Snapshot used by the device shadow to build the reported state. */
  public snapshot(): Readonly<MachineSnapshot> {
    return this.machine.snapshot();
  }

  /** Publication used by the interactive adapter timer. */
  public publishPeriodicTelemetry(): void {
    this.publish("periodic");
  }

  private publish(event: TelemetryEvent): void {
    this.publisher.publish(
      this.createTelemetry(event, this.machine.snapshot()),
    );
  }

  private createTelemetry(
    event: TelemetryEvent,
    snapshot: Readonly<MachineSnapshot>,
  ): Readonly<Telemetry> {
    return Object.freeze({
      timestamp: this.clock.now().toISOString(),
      event,
      state: snapshot.state,
      waterMl: snapshot.waterMl,
      coffeeG: snapshot.coffeeG,
      temperatureC: snapshot.temperatureC,
      espressosBrewed: snapshot.espressosBrewed,
    });
  }
}

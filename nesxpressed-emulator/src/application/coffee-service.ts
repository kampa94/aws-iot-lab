import type { Clock } from "../clock";
import { DomainError } from "../domain/errors";
import type { MachineSnapshot } from "../domain/coffee-machine";
import type { MaintenanceWarning } from "../domain/coffee-machine";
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
  descale(): void | Promise<void>;
}

/**
 * Observer for local machine transitions. Adapters such as the device shadow
 * subscribe so they can publish I/O without the domain knowing about it.
 * `status` does not notify: it does not change the machine.
 */
export type MachineStateListener = () => void;

/**
 * Application orchestration shared by the one-shot CLI and the REPL.
 * Handlers always publish the DTO for the state actually reached.
 */
export class CoffeeService implements CliHandler {
  private readonly machine: CoffeeMachine;
  private readonly publisher: TelemetryPublisher;
  private readonly clock: Clock;
  private readonly stateListeners: MachineStateListener[] = [];
  /** Warnings already announced: only new ones trigger a telemetry event. */
  private lastWarnings: readonly MaintenanceWarning[];

  public constructor(
    machine: CoffeeMachine,
    publisher: TelemetryPublisher,
    clock: Clock,
  ) {
    this.machine = machine;
    this.publisher = publisher;
    this.clock = clock;
    // A restored machine may already be past a threshold: its warnings are
    // current state, not news, so they do not fire an event at startup.
    this.lastWarnings = machine.maintenanceWarnings();
  }

  /** Registers an observer invoked after a handler that may change the machine. */
  public addStateListener(listener: MachineStateListener): void {
    this.stateListeners.push(listener);
  }

  public status(): void {
    this.publish("status");
  }

  public powerOn(): void {
    this.machine.powerOn();
    this.publish("power_on");
    this.notifyStateChanged();
  }

  public powerOff(): void {
    this.machine.powerOff();
    this.publish("power_off");
    this.notifyStateChanged();
  }

  /** Applies the cloud-requested factory reset and reports its final state. */
  public factoryReset(): void {
    this.machine.factoryReset();
    this.publish("factory_reset");
    this.notifyStateChanged();
  }

  /** Marks maintenance as performed and announces the clean state. */
  public descale(): void {
    this.machine.descale();
    this.lastWarnings = this.machine.maintenanceWarnings();
    this.publish("descale_completed");
    this.notifyStateChanged();
  }

  /**
   * Runs the whole cycle without real waits. Heating and recipe duration are
   * converted into deterministic domain ticks. A refusal after heating still
   * notifies listeners: the machine may already have left its previous state.
   */
  public brew(_options?: BrewOptions): void {
    try {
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
    } finally {
      this.notifyStateChanged();
    }
  }

  public refillWater(options: RefillOptions): void {
    this.machine.refillWater(options.amount);
    this.publish("water_refilled");
    this.notifyStateChanged();
  }

  public refillCoffee(options: RefillOptions): void {
    this.machine.refillCoffee(options.amount);
    this.publish("coffee_refilled");
    this.notifyStateChanged();
  }

  /** Tick used by the interactive adapter timer. */
  public advance(milliseconds: number): void {
    this.machine.advance(milliseconds);
    this.notifyStateChanged();
  }

  /** Snapshot used by the device shadow to build the reported state. */
  public snapshot(): Readonly<MachineSnapshot> {
    return this.machine.snapshot();
  }

  /** Publication used by the interactive adapter timer. */
  public publishPeriodicTelemetry(): void {
    this.publish("periodic");
  }

  private notifyStateChanged(): void {
    // A threshold newly crossed is news: it fires a dedicated telemetry event
    // once, while the warnings array keeps carrying the ongoing state.
    const current = this.machine.maintenanceWarnings();
    if (current.length > this.lastWarnings.length) {
      this.publish("maintenance_warning");
    }
    this.lastWarnings = current;
    for (const listener of this.stateListeners) {
      listener();
    }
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
      boilerOnMs: snapshot.boilerOnMs,
      waterPumpedMlTotal: snapshot.waterPumpedMlTotal,
      brewsSinceDescale: snapshot.brewsSinceDescale,
      warnings: this.machine.maintenanceWarnings(),
    });
  }
}

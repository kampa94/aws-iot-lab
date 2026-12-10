import { DomainError } from "./errors";

/** Allowed states of the aggregate. */
export type CoffeeMachineState = "off" | "heating" | "ready" | "brewing";

export interface EspressoRecipe {
  readonly waterMl: number;
  readonly coffeeG: number;
  readonly durationMs: number;
}

/** Immutable parameters used by the machine. */
export interface MachineConfiguration {
  readonly ambientTemperatureC: number;
  readonly targetTemperatureC: number;
  readonly heatingRateCPerSecond: number;
  readonly waterCapacityMl: number;
  readonly coffeeCapacityG: number;
  readonly initialWaterMl: number;
  readonly initialCoffeeG: number;
  readonly recipe: EspressoRecipe;
}

/** Immutable view of the aggregate, without references to its internal state. */
export interface MachineSnapshot {
  readonly state: CoffeeMachineState;
  readonly waterMl: number;
  readonly coffeeG: number;
  readonly temperatureC: number;
  readonly espressosBrewed: number;
  readonly remainingBrewTimeMs: number;
}

function requirePositive(value: number, field: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new DomainError(
      "INVALID_CONFIGURATION",
      `Invalid machine configuration: "${field}" must be a finite, positive number.`,
    );
  }
}

function requireNonNegative(value: number, field: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new DomainError(
      "INVALID_CONFIGURATION",
      `Invalid machine configuration: "${field}" must be a finite, non-negative number.`,
    );
  }
}

function validateConfiguration(configuration: MachineConfiguration): void {
  requirePositive(configuration.ambientTemperatureC, "ambientTemperatureC");
  requirePositive(configuration.targetTemperatureC, "targetTemperatureC");
  requirePositive(
    configuration.heatingRateCPerSecond,
    "heatingRateCPerSecond",
  );
  requirePositive(configuration.waterCapacityMl, "waterCapacityMl");
  requirePositive(configuration.coffeeCapacityG, "coffeeCapacityG");
  requireNonNegative(configuration.initialWaterMl, "initialWaterMl");
  requireNonNegative(configuration.initialCoffeeG, "initialCoffeeG");
  requirePositive(configuration.recipe.waterMl, "recipe.waterMl");
  requirePositive(configuration.recipe.coffeeG, "recipe.coffeeG");
  requirePositive(configuration.recipe.durationMs, "recipe.durationMs");

  if (configuration.targetTemperatureC <= configuration.ambientTemperatureC) {
    throw new DomainError(
      "INVALID_CONFIGURATION",
      "Invalid machine configuration: target temperature must be greater than ambient temperature.",
    );
  }
  if (configuration.initialWaterMl > configuration.waterCapacityMl) {
    throw new DomainError(
      "INVALID_CONFIGURATION",
      "Invalid machine configuration: initial water exceeds capacity.",
    );
  }
  if (configuration.initialCoffeeG > configuration.coffeeCapacityG) {
    throw new DomainError(
      "INVALID_CONFIGURATION",
      "Invalid machine configuration: initial coffee exceeds capacity.",
    );
  }
  if (configuration.recipe.waterMl > configuration.waterCapacityMl) {
    throw new DomainError(
      "INVALID_CONFIGURATION",
      "Invalid machine configuration: recipe requires more water than the capacity.",
    );
  }
  if (configuration.recipe.coffeeG > configuration.coffeeCapacityG) {
    throw new DomainError(
      "INVALID_CONFIGURATION",
      "Invalid machine configuration: recipe requires more coffee than the capacity.",
    );
  }
}

/**
 * Deterministic coffee-machine aggregate.
 *
 * It knows nothing about timers, console, filesystem, or clocks: every time
 * advance arrives explicitly through `advance`.
 */
export class CoffeeMachine {
  private readonly machineConfiguration: Readonly<MachineConfiguration>;
  private state: CoffeeMachineState = "off";
  private waterMl: number;
  private coffeeG: number;
  private temperatureC: number;
  private espressosBrewed = 0;
  private remainingBrewTimeMs = 0;

  public constructor(configuration: MachineConfiguration) {
    validateConfiguration(configuration);
    this.machineConfiguration = Object.freeze({
      ...configuration,
      recipe: Object.freeze({ ...configuration.recipe }),
    });
    this.waterMl = configuration.initialWaterMl;
    this.coffeeG = configuration.initialCoffeeG;
    this.temperatureC = configuration.ambientTemperatureC;
  }

  /** The single immutable configuration used by the machine and its service. */
  public get configuration(): Readonly<MachineConfiguration> {
    return this.machineConfiguration;
  }

  /** Powers on the machine. This call is idempotent when already powered on. */
  public powerOn(): void {
    if (this.state !== "off") {
      return;
    }
    this.state = "heating";
  }

  /** Powers off the machine and resets the boiler to ambient temperature. */
  public powerOff(): void {
    this.ensureNotBrewing("power off the machine");
    if (this.state === "off") {
      return;
    }
    this.state = "off";
    this.temperatureC = this.machineConfiguration.ambientTemperatureC;
  }

  /**
   * Starts an espresso. Resources are checked and consumed atomically before
   * the state changes; the counter increases only when brewing completes.
   */
  public brew(): void {
    if (this.state === "brewing") {
      throw new DomainError(
        "BREW_IN_PROGRESS",
        "Cannot brew: another brew is already in progress.",
      );
    }
    if (this.state !== "ready") {
      throw new DomainError(
        "MACHINE_NOT_READY",
        `Cannot brew: machine is in state "${this.state}", not "ready".`,
      );
    }

    const { waterMl, coffeeG, durationMs } = this.machineConfiguration.recipe;
    if (this.waterMl < waterMl) {
      throw new DomainError(
        "INSUFFICIENT_WATER",
        `Insufficient water: ${waterMl} ml required, ${this.waterMl} ml available.`,
      );
    }
    if (this.coffeeG < coffeeG) {
      throw new DomainError(
        "INSUFFICIENT_COFFEE",
        `Insufficient coffee: ${coffeeG} g required, ${this.coffeeG} g available.`,
      );
    }

    this.waterMl -= waterMl;
    this.coffeeG -= coffeeG;
    this.remainingBrewTimeMs = durationMs;
    this.state = "brewing";
  }

  /** Refills water without exceeding the tank capacity. */
  public refillWater(amountMl: number): void {
    this.ensureNotBrewing("refill water");
    this.validateAmount(amountMl);
    if (this.waterMl + amountMl > this.machineConfiguration.waterCapacityMl) {
      throw new DomainError(
        "WATER_CAPACITY_EXCEEDED",
        `Water refill rejected: ${this.waterMl} ml + ${amountMl} ml exceed the capacity of ${this.machineConfiguration.waterCapacityMl} ml.`,
      );
    }
    this.waterMl += amountMl;
  }

  /** Refills coffee without exceeding the container capacity. */
  public refillCoffee(amountG: number): void {
    this.ensureNotBrewing("refill coffee");
    this.validateAmount(amountG);
    if (this.coffeeG + amountG > this.machineConfiguration.coffeeCapacityG) {
      throw new DomainError(
        "COFFEE_CAPACITY_EXCEEDED",
        `Coffee refill rejected: ${this.coffeeG} g + ${amountG} g exceed the capacity of ${this.machineConfiguration.coffeeCapacityG} g.`,
      );
    }
    this.coffeeG += amountG;
  }

  /** Advances the simulation by the exact number of milliseconds supplied. */
  public advance(milliseconds: number): void {
    if (!Number.isFinite(milliseconds) || milliseconds < 0) {
      throw new DomainError(
        "INVALID_TICK",
        `Invalid tick: "${milliseconds}". Use finite, non-negative milliseconds.`,
      );
    }
    if (milliseconds === 0 || this.state === "off" || this.state === "ready") {
      return;
    }

    if (this.state === "heating") {
      const increase =
        (this.machineConfiguration.heatingRateCPerSecond * milliseconds) / 1000;
      this.temperatureC = Math.min(
        this.machineConfiguration.targetTemperatureC,
        this.temperatureC + increase,
      );
      if (this.temperatureC === this.machineConfiguration.targetTemperatureC) {
        this.state = "ready";
      }
      return;
    }

    this.remainingBrewTimeMs = Math.max(
      0,
      this.remainingBrewTimeMs - milliseconds,
    );
    if (this.remainingBrewTimeMs === 0) {
      this.state = "ready";
      this.espressosBrewed += 1;
    }
  }

  /** Returns a new frozen view: external mutations are not allowed. */
  public snapshot(): Readonly<MachineSnapshot> {
    return Object.freeze({
      state: this.state,
      waterMl: this.waterMl,
      coffeeG: this.coffeeG,
      temperatureC: this.temperatureC,
      espressosBrewed: this.espressosBrewed,
      remainingBrewTimeMs: this.remainingBrewTimeMs,
    });
  }

  private validateAmount(amount: number): void {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new DomainError(
        "INVALID_AMOUNT",
        `Invalid amount: "${amount}". Use a finite, positive number.`,
      );
    }
  }

  private ensureNotBrewing(operation: string): void {
    if (this.state === "brewing") {
      throw new DomainError(
        "BREW_IN_PROGRESS",
        `Cannot ${operation} while brewing.`,
      );
    }
  }
}

import { isFinitePositive } from "../lib/validation";
import { DomainError } from "./errors";

/** Allowed states of the aggregate. */
export type CoffeeMachineState = "off" | "heating" | "ready" | "brewing";

export interface EspressoRecipe {
  readonly waterMl: number;
  readonly coffeeG: number;
  readonly durationMs: number;
}

/**
 * Maintenance thresholds of the machine model. Crossing one turns the
 * corresponding warning on until maintenance clears it.
 */
export interface MachineMaintenanceThresholds {
  readonly descaleBrews: number;
  readonly boilerServiceHours: number;
}

/** Warning reasons derived from the lifecycle counters. */
export type MaintenanceWarning = "descale_due" | "boiler_service_due";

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
  readonly maintenance: MachineMaintenanceThresholds;
}

/** Immutable view of the aggregate, without references to its internal state. */
export interface MachineSnapshot {
  readonly state: CoffeeMachineState;
  readonly waterMl: number;
  readonly coffeeG: number;
  readonly temperatureC: number;
  readonly espressosBrewed: number;
  readonly remainingBrewTimeMs: number;
  /** Cumulative boiler-on time in ms; lifetime counter, survives resets. */
  readonly boilerOnMs: number;
  /** Cumulative water pumped through brews in ml; lifetime counter. */
  readonly waterPumpedMlTotal: number;
  /** Brews completed since the last descale; cleared by `descale`. */
  readonly brewsSinceDescale: number;
}

function requirePositive(value: number, field: string): void {
  if (!isFinitePositive(value)) {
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

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Cross-field machine constraints shared with configuration validation. */
export type MachineConstraintViolation =
  | "targetTemperature"
  | "initialWater"
  | "initialCoffee"
  | "recipeWater"
  | "recipeCoffee";

/** Returns the first violated cross-field constraint, or undefined when valid. */
export function findMachineConstraintViolation(
  configuration: Readonly<MachineConfiguration>,
): MachineConstraintViolation | undefined {
  if (configuration.targetTemperatureC <= configuration.ambientTemperatureC) {
    return "targetTemperature";
  }
  if (configuration.initialWaterMl > configuration.waterCapacityMl) {
    return "initialWater";
  }
  if (configuration.initialCoffeeG > configuration.coffeeCapacityG) {
    return "initialCoffee";
  }
  if (configuration.recipe.waterMl > configuration.waterCapacityMl) {
    return "recipeWater";
  }
  if (configuration.recipe.coffeeG > configuration.coffeeCapacityG) {
    return "recipeCoffee";
  }
  return undefined;
}

const CONSTRAINT_MESSAGES: Readonly<Record<MachineConstraintViolation, string>> = {
  targetTemperature:
    "Invalid machine configuration: target temperature must be greater than ambient temperature.",
  initialWater:
    "Invalid machine configuration: initial water exceeds capacity.",
  initialCoffee:
    "Invalid machine configuration: initial coffee exceeds capacity.",
  recipeWater:
    "Invalid machine configuration: recipe requires more water than the capacity.",
  recipeCoffee:
    "Invalid machine configuration: recipe requires more coffee than the capacity.",
};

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
  requirePositive(
    configuration.maintenance.descaleBrews,
    "maintenance.descaleBrews",
  );
  requirePositive(
    configuration.maintenance.boilerServiceHours,
    "maintenance.boilerServiceHours",
  );

  const violation = findMachineConstraintViolation(configuration);
  if (violation !== undefined) {
    throw new DomainError(
      "INVALID_CONFIGURATION",
      CONSTRAINT_MESSAGES[violation],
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
  private boilerOnMs = 0;
  private waterPumpedMlTotal = 0;
  private brewsSinceDescale = 0;

  public constructor(configuration: MachineConfiguration) {
    validateConfiguration(configuration);
    this.machineConfiguration = Object.freeze({
      ...configuration,
      recipe: Object.freeze({ ...configuration.recipe }),
      maintenance: Object.freeze({ ...configuration.maintenance }),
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

  /** Wipes consumables and aborts brewing while preserving lifetime counters. */
  public factoryReset(): void {
    this.state = "off";
    this.waterMl = 0;
    this.coffeeG = 0;
    this.temperatureC = this.machineConfiguration.ambientTemperatureC;
    this.remainingBrewTimeMs = 0;
    // Lifetime counters (espressosBrewed, boilerOnMs, waterPumpedMlTotal,
    // brewsSinceDescale) are machine data: they survive a change of owner.
  }

  /**
   * Marks maintenance as performed: the descale cycle restarts. Boiler
   * service time is never reset: it is a property of the physical boiler.
   */
  public descale(): void {
    this.brewsSinceDescale = 0;
  }

  /** Warning reasons currently active, derived from lifecycle counters. */
  public maintenanceWarnings(): readonly MaintenanceWarning[] {
    const warnings: MaintenanceWarning[] = [];
    if (
      this.brewsSinceDescale
      >= this.machineConfiguration.maintenance.descaleBrews
    ) {
      warnings.push("descale_due");
    }
    if (
      this.boilerOnMs
      >= this.machineConfiguration.maintenance.boilerServiceHours
        * 3_600_000
    ) {
      warnings.push("boiler_service_due");
    }
    return warnings;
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
    if (milliseconds === 0 || this.state === "off") {
      return;
    }

    // The boiler is on while heating, ready, or brewing.
    this.boilerOnMs += milliseconds;
    if (this.state === "ready") {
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
      this.waterPumpedMlTotal += this.machineConfiguration.recipe.waterMl;
      this.brewsSinceDescale += 1;
    }
  }

  /** Restores a persisted snapshot only when every aggregate invariant holds. */
  public restore(snapshot: unknown): void {
    this.validateSnapshot(snapshot);
    this.state = snapshot.state;
    this.waterMl = snapshot.waterMl;
    this.coffeeG = snapshot.coffeeG;
    this.temperatureC = snapshot.temperatureC;
    this.espressosBrewed = snapshot.espressosBrewed;
    this.remainingBrewTimeMs = snapshot.remainingBrewTimeMs;
    // Snapshots written before maintenance counters exist default to zero:
    // a snapshot from an older build stays restorable, corrupt values do not.
    const candidate = snapshot as unknown as Record<string, unknown>;
    this.boilerOnMs = this.restoreCounter(
      candidate.boilerOnMs,
      isFiniteNonNegative,
    );
    this.waterPumpedMlTotal = this.restoreCounter(
      candidate.waterPumpedMlTotal,
      isFiniteNonNegative,
    );
    this.brewsSinceDescale = this.restoreCounter(
      candidate.brewsSinceDescale,
      isNonNegativeSafeInteger,
    );
  }

  /** Missing counters come from an older build; present ones must be valid. */
  private restoreCounter(
    value: unknown,
    isValid: (value: unknown) => value is number,
  ): number {
    if (value === undefined) {
      return 0;
    }
    if (!isValid(value)) {
      this.invalidSnapshot();
    }
    return value;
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
      boilerOnMs: this.boilerOnMs,
      waterPumpedMlTotal: this.waterPumpedMlTotal,
      brewsSinceDescale: this.brewsSinceDescale,
    });
  }

  private validateSnapshot(snapshot: unknown): asserts snapshot is MachineSnapshot {
    if (typeof snapshot !== "object" || snapshot === null) {
      this.invalidSnapshot();
    }
    const candidate = snapshot as Record<string, unknown>;
    const state = candidate.state;
    const waterMl = candidate.waterMl;
    const coffeeG = candidate.coffeeG;
    const temperatureC = candidate.temperatureC;
    const espressosBrewed = candidate.espressosBrewed;
    const remainingBrewTimeMs = candidate.remainingBrewTimeMs;
    if (
      (state !== "off" && state !== "heating" && state !== "ready" && state !== "brewing")
      || !isFiniteNonNegative(waterMl)
      || !isFiniteNonNegative(coffeeG)
      || !isFiniteNonNegative(temperatureC)
      || !isNonNegativeSafeInteger(espressosBrewed)
      || !isFiniteNonNegative(remainingBrewTimeMs)
      || waterMl > this.machineConfiguration.waterCapacityMl
      || coffeeG > this.machineConfiguration.coffeeCapacityG
    ) {
      this.invalidSnapshot();
    }

    const ambient = this.machineConfiguration.ambientTemperatureC;
    const target = this.machineConfiguration.targetTemperatureC;
    const validPhase = state === "off"
      ? temperatureC === ambient && remainingBrewTimeMs === 0
      : state === "heating"
        ? temperatureC >= ambient && temperatureC < target && remainingBrewTimeMs === 0
        : state === "ready"
          ? temperatureC === target && remainingBrewTimeMs === 0
          : temperatureC === target
            && remainingBrewTimeMs > 0
            && remainingBrewTimeMs <= this.machineConfiguration.recipe.durationMs;
    if (!validPhase) {
      this.invalidSnapshot();
    }
  }

  private invalidSnapshot(): never {
    throw new DomainError(
      "INVALID_SNAPSHOT",
      "Invalid persisted machine snapshot: state is inconsistent with the machine configuration.",
    );
  }

  private validateAmount(amount: number): void {
    if (!isFinitePositive(amount)) {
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

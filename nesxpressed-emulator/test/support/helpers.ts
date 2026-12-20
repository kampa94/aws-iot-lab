import { resolve } from "node:path";

import type { Clock } from "../../src/clock";
import type { MachineConfiguration } from "../../src/domain/coffee-machine";

export function machineConfiguration(
  overrides: Partial<MachineConfiguration> = {},
): MachineConfiguration {
  const base: MachineConfiguration = {
    ambientTemperatureC: 20,
    targetTemperatureC: 93,
    heatingRateCPerSecond: 10,
    waterCapacityMl: 1000,
    coffeeCapacityG: 250,
    initialWaterMl: 100,
    initialCoffeeG: 50,
    recipe: {
      waterMl: 30,
      coffeeG: 8,
      durationMs: 3000,
    },
    maintenance: {
      descaleBrews: 200,
      boilerServiceHours: 1000,
    },
  };
  return {
    ...base,
    ...overrides,
    recipe: overrides.recipe ?? { ...base.recipe },
    maintenance: overrides.maintenance ?? { ...base.maintenance },
  };
}

export class FixedClock implements Clock {
  private readonly instant: string;

  public constructor(instant = "2027-01-01T00:00:00.000Z") {
    this.instant = instant;
  }

  public now(): Date {
    return new Date(this.instant);
  }
}

export function projectFile(...segments: string[]): string {
  return resolve(__dirname, "../../..", ...segments);
}

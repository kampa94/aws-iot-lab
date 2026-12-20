import {ValidationError} from "../lib/validate";

export type DesiredPower = "on" | "off";

/**
 * Desired state accepted by the nExpressed coffee machine:
 * - power: switch the machine on or off;
 * - waterMl: target water level in the tank (absolute, ml);
 * - coffeeG: target coffee amount in the container (absolute, g);
 * - brew: one-shot espresso request, consumed by the device when honored;
 * - reset: one-shot factory reset of consumables, preserving life counters;
 * - descale: one-shot maintenance mark, restarting the descale counter.
 */
export interface DesiredState {
    readonly power?: DesiredPower;
    readonly waterMl?: number;
    readonly coffeeG?: number;
    readonly brew?: true;
    readonly reset?: true;
    readonly descale?: true;
}

const DESIRED_KEYS = ["power", "waterMl", "coffeeG", "brew", "reset", "descale"] as const;

/** Generous hard bound: the device enforces its own tank capacity. */
const MAX_LEVEL = 1_000_000;

function parseLevel(value: unknown, field: "waterMl" | "coffeeG"): number {
    if (
        typeof value !== "number"
        || !Number.isSafeInteger(value)
        || value < 0
        || value > MAX_LEVEL
    ) {
        throw new ValidationError(
            `Desired state field "${field}" must be an integer `
            + `between 0 and ${MAX_LEVEL}.`,
        );
    }
    return value;
}

/** Parses and whitelists a desired-state request body. */
export function parseDesiredState(value: unknown): DesiredState {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new ValidationError("Desired state must be an object.");
    }
    const source = value as Record<string, unknown>;
    for (const key of Object.keys(source)) {
        if (!(DESIRED_KEYS as readonly string[]).includes(key)) {
            throw new ValidationError(`Unknown desired state field "${key}".`);
        }
    }

    let power: DesiredPower | undefined;
    if (Object.hasOwn(source, "power")) {
        const value = source.power;
        if (value !== "on" && value !== "off") {
            throw new ValidationError(
                'Desired state field "power" must be "on" or "off".',
            );
        }
        power = value;
    }

    let waterMl: number | undefined;
    if (Object.hasOwn(source, "waterMl")) {
        waterMl = parseLevel(source.waterMl, "waterMl");
    }

    let coffeeG: number | undefined;
    if (Object.hasOwn(source, "coffeeG")) {
        coffeeG = parseLevel(source.coffeeG, "coffeeG");
    }

    let brew: true | undefined;
    if (Object.hasOwn(source, "brew")) {
        if (source.brew !== true) {
            throw new ValidationError(
                'Desired state field "brew" accepts only true.',
            );
        }
        brew = true;
    }

    let reset: true | undefined;
    if (Object.hasOwn(source, "reset")) {
        if (source.reset !== true) {
            throw new ValidationError(
                'Desired state field "reset" accepts only true.',
            );
        }
        reset = true;
    }

    let descale: true | undefined;
    if (Object.hasOwn(source, "descale")) {
        if (source.descale !== true) {
            throw new ValidationError(
                'Desired state field "descale" accepts only true.',
            );
        }
        descale = true;
    }

    if (
        power === undefined
        && waterMl === undefined
        && coffeeG === undefined
        && brew === undefined
        && reset === undefined
        && descale === undefined
    ) {
        throw new ValidationError(
            'Desired state must include at least one field among '
            + '"power", "waterMl", "coffeeG", "brew", "reset" and "descale".',
        );
    }

    return {
        ...(power === undefined ? {} : {power}),
        ...(waterMl === undefined ? {} : {waterMl}),
        ...(coffeeG === undefined ? {} : {coffeeG}),
        ...(brew === undefined ? {} : {brew}),
        ...(reset === undefined ? {} : {reset}),
        ...(descale === undefined ? {} : {descale}),
    };
}

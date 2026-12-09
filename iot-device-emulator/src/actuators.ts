// Attuatori del condizionatore: led, fan, termostato.
// applyDelta applica alle proprietà note il delta "desired" ricevuto dallo shadow.

import {Actuators, Thermostat, thermostatState} from './types';

const VALID_STATES: readonly string[] = ['off', 'cool', 'heat'];
const BOOLEAN_KEYS = ['led', 'fan'] as const;

export function createActuators(): Actuators {
    return {
        led: false,
        fan: false,
        thermostat: {
            setpoint: 22,
            state: 'off',
        },
    };
}

function isThermostatState(value: unknown): value is thermostatState {
    return typeof value === 'string' && VALID_STATES.includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Estrae dal valore ricevuto solo i campi del termostato validi. Ritorna {} se non ce n'è nessuno.
function parseThermostat(value: unknown): Partial<Thermostat> {
    if (!isRecord(value)) return {};
    const patch: Partial<Thermostat> = {};
    if (typeof value.setpoint === 'number') patch.setpoint = value.setpoint;
    if (isThermostatState(value.state)) patch.state = value.state;
    return patch;
}

// Applica i campi validi del delta e ritorna i nomi di quelli effettivamente modificati.
export function applyDelta(actuators: Actuators, delta: Record<string, unknown>): string[] {
    const applied: string[] = [];

    for (const key of BOOLEAN_KEYS) {
        const value = delta[key];
        if (typeof value === 'boolean') {
            actuators[key] = value;
            applied.push(key);
        }
    }

    const thermostat = parseThermostat(delta.thermostat);
    if (Object.keys(thermostat).length > 0) {
        Object.assign(actuators.thermostat, thermostat);
        applied.push('thermostat');
    }

    return applied;
}

// Copia per serializzazione: nessun riferimento condiviso allo stato interno.
export function snapshot(actuators: Actuators): Actuators {
    return {
        led: actuators.led,
        fan: actuators.fan,
        thermostat: {...actuators.thermostat},
    };
}
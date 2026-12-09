// Attuatori del condizionatore: led, fan, termostato.
// applyDelta applica alle proprietà note il delta "desired" ricevuto dallo shadow.

import {Actuators, isThermostatState, ShadowDelta, Thermostat} from './types';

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

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Estrae dal valore ricevuto solo i campi del termostato validi. Ritorna {} se non ce n'è nessuno.
function parseThermostat(value: unknown): Partial<Thermostat> {
    if (!isRecord(value)) return {};
    const patch: Partial<Thermostat> = {};
    if (typeof value.setpoint === 'number' && Number.isFinite(value.setpoint)) {
        patch.setpoint = value.setpoint;
    }
    if (isThermostatState(value.state)) patch.state = value.state;
    return patch;
}

// Applica i campi validi del delta e ritorna i nomi di quelli effettivamente modificati.
export function applyDelta(actuators: Actuators, delta: ShadowDelta): string[] {
    const applied: string[] = [];

    for (const key of BOOLEAN_KEYS) {
        const value = delta[key];
        if (typeof value === 'boolean' && actuators[key] !== value) {
            actuators[key] = value;
            applied.push(key);
        }
    }

    const thermostat = parseThermostat(delta.thermostat);
    let thermostatChanged = false;
    if (thermostat.setpoint !== undefined && actuators.thermostat.setpoint !== thermostat.setpoint) {
        actuators.thermostat.setpoint = thermostat.setpoint;
        thermostatChanged = true;
    }
    if (thermostat.state !== undefined && actuators.thermostat.state !== thermostat.state) {
        actuators.thermostat.state = thermostat.state;
        thermostatChanged = true;
    }
    if (thermostatChanged) applied.push('thermostat');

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

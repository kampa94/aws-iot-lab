// Attuatori del condizionatore: led, fan, termostato.
// applyDelta applica alle proprietà note il delta "desired" ricevuto dal shadow.

import {Actuators, thermostatState, Thermostat} from './types';

const VALID_STATE: thermostatState[] = ['off', 'cool', 'heat'];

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

function isStatoValido(value: unknown): value is thermostatState {
    return typeof value === 'string' && (VALID_STATE as string[]).includes(value);
}

// Patch tipizzato: i campi sono opzionali e termostato accetta aggiornamenti parziali.
interface ActuatorsPatch {
    led?: boolean;
    fan?: boolean;
    termostato?: Partial<Thermostat>;
}

// Applica il patch solo ai campi presenti: nessuna proprietà cancellata o inventata.
function mergeInto(target: Actuators, patch: ActuatorsPatch): void {
    if (patch.led !== undefined) target.led = patch.led;
    if (patch.fan !== undefined) target.fan = patch.fan;
    if (patch.termostato !== undefined) Object.assign(target.thermostat, patch.termostato);
}

// delta: proprietà desired cambiate (es. {"termostato":{"setpoint":20}})
export function applyDelta(actuators: Actuators, delta: Record<string, unknown>): string[] {
    const patch: ActuatorsPatch = {};
    for (const [key, value] of Object.entries(delta)) {
        if (key === 'termostato' && typeof value === 'object' && value !== null) {
            const v = value as Record<string, unknown>;
            const t: Partial<Thermostat> = {};
            if (typeof v.setpoint === 'number') t.setpoint = v.setpoint;
            if (isStatoValido(v.stato)) t.state = v.stato;
            patch.termostato = t;
        } else if (key === 'led') {
            patch.led = Boolean(value);
        } else if (key === 'fan') {
            patch.fan = Boolean(value);
        }
    }
    const applicate = Object.keys(patch);
    if (applicate.length === 0) return [];
    mergeInto(actuators, patch);
    return applicate;
}

// Copia per serializzazione: nessun riferimento condiviso allo stato interno.
export function snapshot(actuators: Actuators): Pick<Actuators, 'led' | 'fan' | 'thermostat'> {
    return {
        led: actuators.led,
        fan: actuators.fan,
        thermostat: {...actuators.thermostat},
    };
}

// Generatore telemetria sample: condizionatore con sensore ambiente.
// Stato random-walk; la temperatura reagisce al termostato e al fan.

import {Actuators, TelemetrySample, Thermostat} from './types';

export const FW_VERSION = '1.1.0';

interface Limiti {
    min: number;
    max: number;
    passo: number;
}

// Temperatura in °C, umidità in %, batteria in %.
const LIMITS: Record<'temperatura' | 'umidita', Limiti> = {
    temperatura: {min: 12, max: 32, passo: 0.8},
    umidita: {min: 25, max: 75, passo: 3},
};

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}

export function createState(): TelemetrySample {
    return {
        temperature: 26,
        humidity: 55,
        battery: 100,
    };
}

// Il condizionatore sposta la temperatura verso il setpoint.
function deltaThermostat(temperature: number, thermostat: Thermostat, fan: boolean): number {
    let delta = 0;
    if (thermostat.state === 'cool' && temperature > thermostat.setpoint) {
        delta = -0.3;
    } else if (thermostat.state === 'heat' && temperature < thermostat.setpoint) {
        delta = 0.3;
    }
    // Ventola accesa: scambio termico più veloce.
    if (delta !== 0 && fan) {
        delta *= 1.5;
    }
    return delta;
}

export function currentSample(state: TelemetrySample): TelemetrySample {
    return {
        temperature: Number(state.temperature.toFixed(2)),
        humidity: Number(state.humidity.toFixed(1)),
        battery: Number(state.battery.toFixed(2)),
    };
}

export function nextSample(
    state: TelemetrySample,
    actuators: Actuators,
    random: () => number = Math.random
): TelemetrySample {
    const ac = deltaThermostat(state.temperature, actuators.thermostat, actuators.fan);
    const rumore = (random() - 0.5) * LIMITS.temperatura.passo;
    state.temperature = clamp(state.temperature + ac + rumore, LIMITS.temperatura.min, LIMITS.temperatura.max);

    // Raffreddando l'aria si deumidifica leggermente.
    const deumidifica = ac < 0 ? -0.2 : 0;
    state.humidity = clamp(state.humidity + deumidifica + (random() - 0.5) * LIMITS.umidita.passo, LIMITS.umidita.min, LIMITS.umidita.max);

    // Batteria: scarica base, maggiorata da compressore e ventola.
    let drain = 0.02;
    if (actuators.thermostat.state !== 'off') drain += 0.03;
    if (actuators.fan) drain += 0.02;
    state.battery = clamp(state.battery - random() * drain, 0, 100);

    return currentSample(state);
}

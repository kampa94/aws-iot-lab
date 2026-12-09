// Generatore telemetria sample: condizionatore con sensore ambiente.
// Stato random-walk; la temperatura reagisce al termostato e al fan.

const FW_VERSION = '1.1.0';

// Temperatura in °C, umidità in %, batteria in %.
const LIMITS = {
    temperatura: { min: 12, max: 32, passo: 0.8 },
    umidita: { min: 25, max: 75, passo: 3 },
};

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function createState() {
    return {
        temperatura: 26,
        umidita: 55,
        batteria: 100,
    };
}

// Il condizionatore sposta la temperatura verso il setpoint.
function deltaTermostato(temperatura, termostato, fan) {
    const { stato, setpoint } = termostato;
    let delta = 0;
    if (stato === 'cool' && temperatura > setpoint) delta = -0.3;
    else if (stato === 'heat' && temperatura < setpoint) delta = 0.3;
    // Ventola accesa: scambio termico più veloce.
    if (delta !== 0 && fan) delta *= 1.5;
    return delta;
}

function currentSample(state) {
    return {
        temperatura: Number(state.temperatura.toFixed(2)),
        umidita: Number(state.umidita.toFixed(1)),
        batteria: Number(state.batteria.toFixed(2)),
    };
}

function nextSample(state, actuators) {
    const ac = deltaTermostato(state.temperatura, actuators.termostato, actuators.fan);
    const rumore = (Math.random() - 0.5) * LIMITS.temperatura.passo;
    state.temperatura = clamp(state.temperatura + ac + rumore, LIMITS.temperatura.min, LIMITS.temperatura.max);

    // Raffreddando l'aria si deumidifica leggermente.
    const deumidifica = ac < 0 ? -0.2 : 0;
    state.umidita = clamp(state.umidita + deumidifica + (Math.random() - 0.5) * LIMITS.umidita.passo, LIMITS.umidita.min, LIMITS.umidita.max);

    // Batteria: scarica base, maggiorata da compressore e ventola.
    let drain = 0.02;
    if (actuators.termostato.stato !== 'off') drain += 0.03;
    if (actuators.fan) drain += 0.02;
    state.batteria = clamp(state.batteria - Math.random() * drain, 0, 100);

    return currentSample(state);
}

module.exports = {
    FW_VERSION,
    createState,
    currentSample,
    nextSample,
};

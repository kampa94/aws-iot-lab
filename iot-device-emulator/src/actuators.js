// Attuatori del condizionatore: led, fan, termostato.
// applyDelta applica alle proprietà note il delta "desired" ricevuto dal shadow.

const STATI_VALIDI = ['off', 'cool', 'heat'];

function createActuators() {
    return {
        led: false,
        fan: false,
        termostato: {
            setpoint: 22,
            stato: 'off',
        },
    };
}

function isValida(stato) {
    return STATI_VALIDI.includes(stato);
}

function deepMerge(target, patch) {
    for (const [key, value] of Object.entries(patch)) {
        if (value && typeof value === 'object' && !Array.isArray(value)
            && target[key] && typeof target[key] === 'object') {
            deepMerge(target[key], value);
        } else {
            target[key] = value;
        }
    }
    return target;
}

// delta: proprietà desired cambiate (es. {"termostato":{"setpoint":20}})
function applyDelta(actuators, delta) {
    const patch = {};
    for (const [key, value] of Object.entries(delta)) {
        if (!(key in actuators)) continue;
        if (key === 'termostato') {
            const t = {};
            if (value.setpoint !== undefined) t.setpoint = Number(value.setpoint);
            if (value.stato !== undefined && isValida(value.stato)) t.stato = value.stato;
            patch[key] = t;
        } else {
            patch[key] = Boolean(value);
        }
    }
    const applicate = Object.keys(patch);
    if (applicate.length === 0) return [];
    deepMerge(actuators, patch);
    return applicate;
}

// Copia per serializzazione: nessun riferimento condiviso allo stato interno.
function snapshot(actuators) {
    return {
        led: actuators.led,
        fan: actuators.fan,
        termostato: { ...actuators.termostato },
    };
}

module.exports = {
    createActuators,
    applyDelta,
    snapshot,
};

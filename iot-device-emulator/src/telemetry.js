// Generatore telemetria sample: sensore ambiente.
// Stato random-walk: valori realistici, piccole variazioni tra una lettura e la successiva.

const FW_VERSION = '1.0.0';

// Temperatura in °C, umidità in %, batteria in %.
const LIMITS = {
  temperatura: { min: 18, max: 26, passo: 0.8 },
  umidita: { min: 35, max: 65, passo: 3 },
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function createState() {
  return {
    temperatura: 22,
    umidita: 50,
    batteria: 100,
  };
}

function nextSample(state) {
  for (const [key, { min, max, passo }] of Object.entries(LIMITS)) {
    const delta = (Math.random() - 0.5) * passo;
    state[key] = clamp(state[key] + delta, min, max);
  }
  // Batteria: scarica lenta, ~0.02% per lettura.
  state.batteria = clamp(state.batteria - Math.random() * 0.02, 0, 100);

  return {
    temperatura: Number(state.temperatura.toFixed(2)),
    umidita: Number(state.umidita.toFixed(1)),
    batteria: Number(state.batteria.toFixed(2)),
  };
}

module.exports = {
  FW_VERSION,
  createState,
  nextSample,
};

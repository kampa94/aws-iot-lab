const test = require('node:test');
const assert = require('node:assert/strict');

const {Emulator} = require('../dist/emulator');

function config() {
    return {
        deviceId: 'ac-01',
        intervalMs: 1,
        mode: 'mock',
        topic: 'devices/{deviceId}/data',
    };
}

test('emulatore: continua dopo un errore publish e stop non chiude il publisher', {timeout: 1000}, async () => {
    const originalLog = console.log;
    const originalError = console.error;
    const errors = [];
    console.log = () => {};
    console.error = (message) => errors.push(String(message));

    let emulator;
    let publishes = 0;
    let closes = 0;
    const publisher = {
        publish: async () => {
            publishes++;
            if (publishes === 1) throw new Error('errore di prova');
            emulator.stop();
        },
        close: async () => {
            closes++;
        },
    };
    emulator = new Emulator(config(), publisher, null);

    try {
        await emulator.start();
    } finally {
        console.log = originalLog;
        console.error = originalError;
    }

    assert.equal(publishes, 2);
    assert.equal(closes, 0);
    assert.match(errors.join('\n'), /Errore publish su devices\/ac-01\/data: errore di prova/);
});

test('emulatore: delta no-op non generano reported', {timeout: 1000}, async () => {
    const originalLog = console.log;
    console.log = () => {};

    let emulator;
    let onDelta;
    let publishes = 0;
    const reports = [];
    const shadow = {
        subscribe: async (handler) => {
            onDelta = handler;
        },
        publish: async (state) => {
            reports.push(state);
        },
    };
    const publisher = {
        publish: async () => {
            publishes++;
            await onDelta({led: false, thermostat: {setpoint: 22, state: 'off'}});
            await onDelta({led: true});
            await onDelta({led: true});
            emulator.stop();
        },
        close: async () => {},
    };
    emulator = new Emulator(config(), publisher, shadow);

    try {
        await emulator.start();
    } finally {
        console.log = originalLog;
    }

    assert.equal(publishes, 1);
    assert.equal(reports.length, 1);
    assert.equal(reports[0].led, true);
});

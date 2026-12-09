const test = require('node:test');
const assert = require('node:assert/strict');

const {applyDelta, createActuators, snapshot} = require('../dist/actuators');

test('applyDelta applica un delta valido', () => {
    const actuators = createActuators();

    const applied = applyDelta(actuators, {
        led: true,
        fan: true,
        thermostat: {setpoint: 20, state: 'cool'},
    });

    assert.deepEqual(applied, ['led', 'fan', 'thermostat']);
    assert.deepEqual(snapshot(actuators), {
        led: true,
        fan: true,
        thermostat: {setpoint: 20, state: 'cool'},
    });
});

test('applyDelta ignora valori non validi o non finiti', () => {
    const actuators = createActuators();
    const before = snapshot(actuators);

    const applied = applyDelta(actuators, {
        led: 'true',
        fan: 1,
        thermostat: {setpoint: Number.POSITIVE_INFINITY, state: 'warm'},
        unknown: true,
    });
    const nan = applyDelta(actuators, {thermostat: {setpoint: Number.NaN}});

    assert.deepEqual(applied, []);
    assert.deepEqual(nan, []);
    assert.deepEqual(snapshot(actuators), before);
});

test('applyDelta non riporta assegnazioni no-op', () => {
    const actuators = createActuators();
    applyDelta(actuators, {led: true, thermostat: {setpoint: 20, state: 'cool'}});
    const before = snapshot(actuators);

    const applied = applyDelta(actuators, {
        led: true,
        fan: false,
        thermostat: {setpoint: 20, state: 'cool'},
    });

    assert.deepEqual(applied, []);
    assert.deepEqual(snapshot(actuators), before);
});

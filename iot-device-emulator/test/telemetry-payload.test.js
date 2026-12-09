const test = require('node:test');
const assert = require('node:assert/strict');

const {createActuators} = require('../dist/actuators');
const {buildPayload, buildShadowState, resolveTopic} = require('../dist/payload');
const {createState, nextSample} = require('../dist/telemetry');

test('telemetria: usa la RNG fornita in modo deterministico', () => {
    const values = [1, 0, 1];
    let calls = 0;
    const random = () => {
        const value = values[calls];
        calls++;
        assert.notEqual(value, undefined);
        return value;
    };

    const sample = nextSample(createState(), createActuators(), random);

    assert.deepEqual(sample, {temperature: 26.4, humidity: 53.5, battery: 99.98});
    assert.equal(calls, 3);
});

test('telemetria: termostato e fan seguono lo stesso percorso deterministico', () => {
    const actuators = createActuators();
    actuators.fan = true;
    actuators.thermostat = {setpoint: 20, state: 'cool'};
    const values = [0.5, 0.5, 0];
    let calls = 0;

    const sample = nextSample(createState(), actuators, () => values[calls++]);

    assert.deepEqual(sample, {temperature: 25.55, humidity: 54.8, battery: 100});
    assert.equal(calls, 3);
});

test('payload: clock, campi inglesi e copie degli attuatori', () => {
    const sample = {temperature: 24.25, humidity: 50.4, battery: 88.12};
    const actuators = createActuators();
    actuators.led = true;
    actuators.thermostat = {setpoint: 21, state: 'cool'};

    const payload = buildPayload(
        'ac-01',
        sample,
        actuators,
        () => new Date('2026-12-09T10:00:00.000Z')
    );

    assert.deepEqual(payload, {
        deviceId: 'ac-01',
        timestamp: '2026-12-09T10:00:00.000Z',
        temperature: 24.25,
        humidity: 50.4,
        battery: 88.12,
        led: true,
        fan: false,
        thermostat: {setpoint: 21, state: 'cool'},
        fw: '1.1.0',
    });
    assert.notStrictEqual(payload.thermostat, actuators.thermostat);

    const shadow = buildShadowState(sample, actuators);
    assert.deepEqual(shadow, {
        temperature: 24.25,
        humidity: 50.4,
        battery: 88.12,
        led: true,
        fan: false,
        thermostat: {setpoint: 21, state: 'cool'},
    });
    assert.notStrictEqual(shadow.thermostat, actuators.thermostat);
});

test('resolveTopic sostituisce il placeholder deviceId', () => {
    assert.equal(resolveTopic('devices/{deviceId}/data', 'ac-01'), 'devices/ac-01/data');
});

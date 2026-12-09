// Entry point: legge config.json, avvia publisher, shadow e loop telemetria.

const fs = require('fs');
const path = require('path');

const {FW_VERSION, createState, currentSample, nextSample} = require('./telemetry');
const {createActuators, applyDelta, snapshot} = require('./actuators');
const {createShadow} = require('./shadow');
const {createPublisher} = require('./publisher');

function loadConfig() {
    const configPath = path.join(__dirname, '..', 'config.json');
    return JSON.parse(fs.readFileSync(configPath, 'utf-8'));
}

function resolveTopic(topicTemplate, deviceId) {
    return topicTemplate.replace('{deviceId}', deviceId);
}

function buildPayload(deviceId, sample, actuators) {
    return {
        deviceId,
        timestamp: new Date().toISOString(),
        temperatura: sample.temperatura,
        umidita: sample.umidita,
        batteria: sample.batteria,
        fw: FW_VERSION,
        led: actuators.led,
        fan: actuators.fan,
        termostato: snapshot(actuators).termostato,
    };
}

function buildShadowState(sample, actuators) {
    return {
        temperatura: sample.temperatura,
        umidita: sample.umidita,
        batteria: sample.batteria,
        ...snapshot(actuators),
    };
}

async function main() {
    const config = loadConfig();
    const state = createState();
    const actuators = createActuators();
    const topic = resolveTopic(config.topic, config.deviceId);
    const {publisher, connection} = await createPublisher(config);

    let shadow = null;
    const onDelta = (delta) => {
        const applicate = applyDelta(actuators, delta);
        if (applicate.length > 0 && shadow) {
            shadow.report(buildShadowState(currentSample(state), actuators)).catch((err) => {
                console.error(`[shadow] errore report: ${err.message}`);
            });
        }
    };

    if (connection) {
        shadow = createShadow(connection, config.deviceId, onDelta);
        await shadow.start();
        await shadow.report(buildShadowState(nextSample(state, actuators), actuators));
    } else {
        console.log('[mock] shadow attivo solo in mode "aws"');
    }

    console.log(
        `Emulatore avviato: device=${config.deviceId} mode=${config.mode} ` +
        `topic=${topic} interval=${config.intervalMs}ms`
    );

    let running = true;
    process.on('SIGINT', () => {
        running = false;
        publisher.close().catch(() => {
        }).finally(() => process.exit(0));
    });

    while (running) {
        const sample = nextSample(state, actuators);
        try {
            await publisher.publish(topic, buildPayload(config.deviceId, sample, actuators));
        } catch (err) {
            console.error(`Errore publish: ${err.message}`);
        }
        if (shadow) {
            try {
                await shadow.report(buildShadowState(sample, actuators));
            } catch (err) {
                console.error(`Errore report shadow: ${err.message}`);
            }
        }
        await new Promise((resolve) => setTimeout(resolve, config.intervalMs));
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});

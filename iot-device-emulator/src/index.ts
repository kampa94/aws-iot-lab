// Entry point: legge config.json e AWS_IOT_ENDPOINT, avvia publisher, shadow e loop telemetria.

import * as fs from 'fs';
import * as path from 'path';
import {FW_VERSION, createState, currentSample, nextSample} from './telemetry';
import {createActuators, applyDelta, snapshot} from './actuators';
import {createShadow} from './shadow';
import {createPublisher} from './publisher';
import {Actuators, Config, ConfigFile, Payload, Shadow, ShadowState, TelemetrySample} from './types';

function loadConfig(): Config {
    const configPath = path.join(__dirname, '..', 'config.json');
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as ConfigFile;
    if (raw.mode !== 'mock' && raw.mode !== 'aws') {
        throw new Error(`config.mode non valido: ${raw.mode}`);
    }
    // L'endpoint è dato ambientale: npm start carica .env, mai dentro config.json.
    return {...raw, aws: {...raw.aws, endpoint: process.env.AWS_IOT_ENDPOINT ?? ''}};
}

function resolveTopic(topicTemplate: string, deviceId: string): string {
    return topicTemplate.replace('{deviceId}', deviceId);
}

function buildPayload(deviceId: string, sample: TelemetrySample, actuators: Actuators): Payload {
    return {
        deviceId,
        timestamp: new Date().toISOString(),
        temperatura: sample.temperatura,
        umidita: sample.umidita,
        batteria: sample.batteria,
        led: actuators.led,
        fan: actuators.fan,
        termostato: {...actuators.termostato},
        fw: FW_VERSION,
    };
}

function buildShadowState(sample: TelemetrySample, actuators: Actuators): ShadowState {
    return {
        temperatura: sample.temperatura,
        umidita: sample.umidita,
        batteria: sample.batteria,
        ...snapshot(actuators),
    };
}

async function main(): Promise<void> {
    const config = loadConfig();
    const state = createState();
    const actuators = createActuators();
    const topic = resolveTopic(config.topic, config.deviceId);
    const {publisher, connection} = await createPublisher(config);

    let shadow: Shadow | null = null;
    const onDelta = (delta: Record<string, unknown>): void => {
        const applicate = applyDelta(actuators, delta);
        if (applicate.length > 0 && shadow) {
            shadow.report(buildShadowState(currentSample(state), actuators)).catch((err: Error) => {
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
            console.error(`Errore publish: ${(err as Error).message}`);
        }
        if (shadow) {
            try {
                await shadow.report(buildShadowState(sample, actuators));
            } catch (err) {
                console.error(`Errore report shadow: ${(err as Error).message}`);
            }
        }
        await new Promise((resolve) => setTimeout(resolve, config.intervalMs));
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});

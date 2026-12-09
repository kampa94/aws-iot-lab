import {Actuators, Config, ConfigFile, Payload, ShadowState, TelemetrySample} from "./types";
import * as fs from "node:fs";
import path from "node:path";
import {FW_VERSION} from "./telemetry";
import {snapshot} from "./actuators";

export function loadConfig(): Config {
    const configPath = path.join(__dirname, '..', 'config.json');
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as ConfigFile;
    if (raw.mode !== 'mock' && raw.mode !== 'aws') {
        throw new Error(`config.mode non valido: ${raw.mode}`);
    }
    // L'endpoint è dato ambientale: npm start carica .env, mai dentro config.json.
    return {...raw, aws: {...raw.aws, endpoint: process.env.AWS_IOT_ENDPOINT ?? ''}};
}

export function resolveTopic(topicTemplate: string, deviceId: string): string {
    return topicTemplate.replace('{deviceId}', deviceId);
}

export function buildPayload(deviceId: string, sample: TelemetrySample, actuators: Actuators): Payload {
    return {
        deviceId,
        timestamp: new Date().toISOString(),
        temperature: sample.temperature,
        humidity: sample.humidity,
        battery: sample.battery,
        led: actuators.led,
        fan: actuators.fan,
        thermostat: {...actuators.thermostat},
        fw: FW_VERSION,
    };
}

export function buildShadowState(sample: TelemetrySample, actuators: Actuators): ShadowState {
    return {
        temperature: sample.temperature,
        humidity: sample.humidity,
        battery: sample.battery,
        ...snapshot(actuators),
    };
}

export function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export function logShadowError(err: Error): void {
    console.error(`[shadow] errore report: ${err.message}`);
}

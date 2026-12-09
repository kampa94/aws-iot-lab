import * as fs from 'node:fs';
import path from 'node:path';
import {AwsConfig, Config} from './types';
import {errorMessage} from './errors';

const PROJECT_ROOT = path.resolve(__dirname, '..');
const DEFAULT_CONFIG_PATH = path.join(PROJECT_ROOT, 'config.json');

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredString(value: unknown, field: string): string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new Error(`${field} deve essere una stringa non vuota`);
    }
    return value.trim();
}

function parseAwsConfig(
    value: unknown,
    env: NodeJS.ProcessEnv,
    configDir: string,
    endpointRequired: boolean
): AwsConfig {
    if (!isRecord(value)) {
        throw new Error('config.aws deve essere un oggetto');
    }

    const endpoint = env.AWS_IOT_ENDPOINT?.trim() ?? '';
    if (endpointRequired && endpoint === '') {
        throw new Error('mode "aws" richiede AWS_IOT_ENDPOINT (file .env o variabile d\'ambiente)');
    }

    let port: number | undefined;
    if (value.port !== undefined) {
        if (typeof value.port !== 'number' || !Number.isInteger(value.port) || value.port < 1 || value.port > 65535) {
            throw new Error('config.aws.port deve essere un intero tra 1 e 65535');
        }
        port = value.port;
    }

    if (!isRecord(value.certs)) {
        throw new Error('config.aws.certs deve essere un oggetto con i tre percorsi dei certificati');
    }

    const certificatePath = requiredString(value.certs.certificatePath, 'config.aws.certs.certificatePath');
    const privateKeyPath = requiredString(value.certs.privateKeyPath, 'config.aws.certs.privateKeyPath');
    const caPath = requiredString(value.certs.caPath, 'config.aws.certs.caPath');

    return {
        endpoint,
        ...(port === undefined ? {} : {port}),
        certs: {
            certificatePath: path.resolve(configDir, certificatePath),
            privateKeyPath: path.resolve(configDir, privateKeyPath),
            caPath: path.resolve(configDir, caPath),
        },
    };
}

export function validateConfig(
    raw: unknown,
    env: NodeJS.ProcessEnv = process.env,
    configDir: string = PROJECT_ROOT
): Config {
    if (!isRecord(raw)) {
        throw new Error('config.json deve contenere un oggetto');
    }

    const deviceId = requiredString(raw.deviceId, 'config.deviceId');
    if (typeof raw.intervalMs !== 'number' || !Number.isInteger(raw.intervalMs) || raw.intervalMs <= 0) {
        throw new Error('config.intervalMs deve essere un intero maggiore di 0');
    }
    const intervalMs = raw.intervalMs;

    if (raw.mode !== 'mock' && raw.mode !== 'aws') {
        throw new Error('config.mode non valido: atteso "mock" o "aws"');
    }
    const mode = raw.mode;

    const topic = requiredString(raw.topic, 'config.topic');
    if (topic.split('{deviceId}').length - 1 !== 1) {
        throw new Error('config.topic deve contenere esattamente un placeholder {deviceId}');
    }

    const common = {deviceId, intervalMs, topic};
    if (raw.aws === undefined) {
        if (mode === 'aws') {
            throw new Error('config.aws è obbligatorio in mode "aws"');
        }
        return {...common, mode: 'mock'};
    }

    const aws = parseAwsConfig(raw.aws, env, path.resolve(configDir), mode === 'aws');
    if (mode === 'aws') {
        return {...common, mode, aws};
    }
    return {...common, mode, aws};
}

export function loadConfig(
    configPath: string = DEFAULT_CONFIG_PATH,
    env: NodeJS.ProcessEnv = process.env
): Config {
    const absolutePath = path.resolve(configPath);
    let source: string;
    try {
        source = fs.readFileSync(absolutePath, 'utf8');
    } catch (error: unknown) {
        throw new Error(`Impossibile leggere ${absolutePath}: ${errorMessage(error)}`);
    }

    let raw: unknown;
    try {
        raw = JSON.parse(source) as unknown;
    } catch (error: unknown) {
        throw new Error(`JSON non valido in ${absolutePath}: ${errorMessage(error)}`);
    }

    // L'endpoint è dato ambientale: npm start carica .env, mai dentro config.json.
    return validateConfig(raw, env, path.dirname(absolutePath));
}

// Tipi condivisi dell'emulatore.

export type DeviceMode = 'mock' | 'aws';

export const THERMOSTAT_STATES = ['off', 'cool', 'heat'] as const;
export type thermostatState = typeof THERMOSTAT_STATES[number];

export interface Thermostat {
    setpoint: number;
    state: thermostatState;
}

export interface Actuators {
    led: boolean;
    fan: boolean;
    thermostat: Thermostat;
}

export interface TelemetryState {
    temperature: number;
    humidity: number;
    battery: number;
}

export interface TelemetrySample {
    temperature: number;
    humidity: number;
    battery: number;
}

// Payload MQTT verso la regola IoT (Lambda → DynamoDB/S3).
export interface Payload extends TelemetrySample {
    deviceId: string;
    timestamp: string;
    led: boolean;
    fan: boolean;
    thermostat: Thermostat;
    fw: string;
}

// Stato reported per il shadow: sensori + attuatori.
export interface ShadowState extends TelemetrySample {
    led: boolean;
    fan: boolean;
    thermostat: Thermostat;
}

export interface AwsCerts {
    certificatePath: string;
    privateKeyPath: string;
    caPath: string;
}

export interface AwsConfig {
    endpoint: string;
    port?: number;
    certs: AwsCerts;
}

export interface Config {
    deviceId: string;
    intervalMs: number;
    mode: DeviceMode;
    topic: string;
    aws: AwsConfig;
}

// Forma di config.json: l'endpoint non c'è, arriva da AWS_IOT_ENDPOINT.
export type ConfigFile = Omit<Config, 'aws'> & { aws: Omit<AwsConfig, 'endpoint'> };

export interface IPublisher {
    publish(topic: string, payload: Payload): Promise<void>;

    close(): Promise<void>;
}

export interface Shadow {
    subscribe(): Promise<void>;

    publish(state: ShadowState): Promise<void>;
}

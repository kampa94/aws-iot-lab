// Tipi condivisi dell'emulatore.

export type DeviceMode = 'mock' | 'aws';

export const THERMOSTAT_STATES = ['off', 'cool', 'heat'] as const;
export type ThermostatState = typeof THERMOSTAT_STATES[number];

export function isThermostatState(value: unknown): value is ThermostatState {
    return typeof value === 'string' && (THERMOSTAT_STATES as readonly string[]).includes(value);
}

export interface Thermostat {
    setpoint: number;
    state: ThermostatState;
}

export interface Actuators {
    led: boolean;
    fan: boolean;
    thermostat: Thermostat;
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

// Delta desired serializzabile; la ricezione MQTT resta validata come unknown.
export interface DesiredState {
    led?: boolean;
    fan?: boolean;
    thermostat?: Partial<Thermostat>;
}

export type ShadowDelta = Record<string, unknown>;
export type ShadowDeltaHandler = (delta: ShadowDelta) => void | Promise<void>;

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

interface BaseConfig {
    deviceId: string;
    intervalMs: number;
    topic: string;
}

export interface MockConfig extends BaseConfig {
    mode: 'mock';
    // Il blocco può restare nel file anche quando non viene usato.
    aws?: AwsConfig;
}

export interface AwsModeConfig extends BaseConfig {
    mode: 'aws';
    aws: AwsConfig;
}

export type Config = MockConfig | AwsModeConfig;

export interface IPublisher {
    publish(topic: string, payload: Payload): Promise<void>;

    close(): Promise<void>;
}

export interface Shadow {
    subscribe(onDelta: ShadowDeltaHandler): Promise<void>;

    publish(state: ShadowState): Promise<void>;
}

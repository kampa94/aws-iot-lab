// Tipi condivisi dell'emulatore.

export type DeviceMode = 'mock' | 'aws';

export type StatoTermostato = 'off' | 'cool' | 'heat';

export interface Termostato {
    setpoint: number;
    stato: StatoTermostato;
}

export interface Actuators {
    led: boolean;
    fan: boolean;
    termostato: Termostato;
}

export interface TelemetryState {
    temperatura: number;
    umidita: number;
    batteria: number;
}

export interface TelemetrySample {
    temperatura: number;
    umidita: number;
    batteria: number;
}

// Payload MQTT verso la regola IoT (Lambda → DynamoDB/S3).
export interface Payload extends TelemetrySample {
    deviceId: string;
    timestamp: string;
    led: boolean;
    fan: boolean;
    termostato: Termostato;
    fw: string;
}

// Stato reported per il shadow: sensori + attuatori.
export interface ShadowState extends TelemetrySample {
    led: boolean;
    fan: boolean;
    termostato: Termostato;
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
export type ConfigFile = Omit<Config, 'aws'> & {aws: Omit<AwsConfig, 'endpoint'>};

export interface Publisher {
    publish(topic: string, payload: Payload): Promise<void>;
    close(): Promise<void>;
}

export interface Shadow {
    start(): Promise<void>;
    report(state: ShadowState): Promise<void>;
}

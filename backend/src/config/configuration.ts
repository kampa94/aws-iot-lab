export const DEFAULT_AWS_REGION = "eu-west-1";
export const DEFAULT_TELEMETRY_TABLE = "nexpressed-telemetry";
export const DEFAULT_PORT = 3000;

export const BACKEND_CONFIGURATION = Symbol("BACKEND_CONFIGURATION");

export interface BackendConfiguration {
    readonly region: string;
    readonly telemetryTable: string;
    readonly port: number;
    readonly adminKey?: string;
    readonly onboardSecretArn?: string;
    readonly iotDataEndpoint?: string;
}

export class ConfigurationError extends Error {
    public readonly code = "INVALID_CONFIGURATION";

    public constructor(message: string) {
        super(message);
        this.name = "ConfigurationError";
    }
}

function nonEmptyEnvironmentValue(
    environment: NodeJS.ProcessEnv,
    name: "AWS_REGION" | "AWS_DEFAULT_REGION" | "TELEMETRY_TABLE",
    defaultValue: string,
): string {
    const configured = environment[name];
    if (configured === undefined) {
        return defaultValue;
    }
    const value = configured.trim();
    if (value.length === 0) {
        throw new ConfigurationError(
            `Invalid configuration: field "${name}" must be a non-empty string.`,
        );
    }
    return value;
}

function optionalNonEmptyEnvironmentValue(
    environment: NodeJS.ProcessEnv,
    name: "ADMIN_KEY" | "ONBOARD_DB_SECRET_ARN" | "IOT_DATA_ENDPOINT",
): string | undefined {
    const configured = environment[name];
    if (configured === undefined) {
        return undefined;
    }
    const value = configured.trim();
    if (value.length === 0) {
        throw new ConfigurationError(
            `Invalid configuration: field "${name}" must be a non-empty string.`,
        );
    }
    return value;
}

function regionFromEnvironment(environment: NodeJS.ProcessEnv): string {
    if (environment.AWS_REGION !== undefined) {
        return nonEmptyEnvironmentValue(environment, "AWS_REGION", DEFAULT_AWS_REGION);
    }
    return nonEmptyEnvironmentValue(
        environment,
        "AWS_DEFAULT_REGION",
        DEFAULT_AWS_REGION,
    );
}

function portFromEnvironment(environment: NodeJS.ProcessEnv): number {
    const configured = environment.PORT;
    if (configured === undefined) {
        return DEFAULT_PORT;
    }
    const value = configured.trim();
    if (!/^\d+$/.test(value)) {
        throw new ConfigurationError(
            'Invalid configuration: field "PORT" must be an integer between 1 and 65535.',
        );
    }
    const port = Number(value);
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
        throw new ConfigurationError(
            'Invalid configuration: field "PORT" must be an integer between 1 and 65535.',
        );
    }
    return port;
}

/** Validates the backend environment before any AWS client or HTTP socket is opened. */
export function loadBackendConfiguration(
    environment: NodeJS.ProcessEnv = process.env,
): Readonly<BackendConfiguration> {
    const adminKey = optionalNonEmptyEnvironmentValue(environment, "ADMIN_KEY");
    const onboardSecretArn = optionalNonEmptyEnvironmentValue(
        environment,
        "ONBOARD_DB_SECRET_ARN",
    );
    const iotDataEndpoint = optionalNonEmptyEnvironmentValue(
        environment,
        "IOT_DATA_ENDPOINT",
    );
    return Object.freeze({
        region: regionFromEnvironment(environment),
        telemetryTable: nonEmptyEnvironmentValue(
            environment,
            "TELEMETRY_TABLE",
            DEFAULT_TELEMETRY_TABLE,
        ),
        port: portFromEnvironment(environment),
        ...(adminKey === undefined ? {} : {adminKey}),
        ...(onboardSecretArn === undefined ? {} : {onboardSecretArn}),
        ...(iotDataEndpoint === undefined ? {} : {iotDataEndpoint}),
    });
}

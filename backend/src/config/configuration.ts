export const DEFAULT_AWS_REGION = "eu-west-1";
export const DEFAULT_TELEMETRY_TABLE = "nexpressed-telemetry";
export const DEFAULT_PORT = 3000;

export const BACKEND_CONFIGURATION = Symbol("BACKEND_CONFIGURATION");

export interface CognitoConfiguration {
    readonly userPoolId: string;
    readonly clientId: string;
}

export interface BackendConfiguration {
    readonly region: string;
    readonly telemetryTable: string;
    readonly port: number;
    /**
     * Required at startup (fail-fast in loadBackendConfiguration); optional
     * here only so guards and services can answer 503 when constructed
     * without it, mirroring the other optional integrations.
     */
    readonly cognito?: CognitoConfiguration;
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

type EnvironmentValueName =
    | "AWS_REGION"
    | "AWS_DEFAULT_REGION"
    | "TELEMETRY_TABLE"
    | "ONBOARD_DB_SECRET_ARN"
    | "IOT_DATA_ENDPOINT"
    | "COGNITO_USER_POOL_ID"
    | "COGNITO_CLIENT_ID";

function invalidEnvironmentValue(
    name: EnvironmentValueName,
): ConfigurationError {
    return new ConfigurationError(
        `Invalid configuration: field "${name}" must be a non-empty string.`,
    );
}

function parseNonEmptyEnvironmentValue(
    configured: string | undefined,
    name: EnvironmentValueName,
): string | undefined {
    if (configured === undefined) {
        return undefined;
    }
    const value = configured.trim();
    if (value.length === 0) {
        throw invalidEnvironmentValue(name);
    }
    return value;
}

function nonEmptyEnvironmentValue(
    environment: NodeJS.ProcessEnv,
    name: "AWS_REGION" | "AWS_DEFAULT_REGION" | "TELEMETRY_TABLE",
    defaultValue: string,
): string {
    return parseNonEmptyEnvironmentValue(environment[name], name)
        ?? defaultValue;
}

function optionalNonEmptyEnvironmentValue(
    environment: NodeJS.ProcessEnv,
    name: "ONBOARD_DB_SECRET_ARN" | "IOT_DATA_ENDPOINT",
): string | undefined {
    return parseNonEmptyEnvironmentValue(environment[name], name);
}

/** Cognito settings are mandatory: a missing or blank value blocks startup. */
function requiredNonEmptyEnvironmentValue(
    environment: NodeJS.ProcessEnv,
    name: "COGNITO_USER_POOL_ID" | "COGNITO_CLIENT_ID",
): string {
    const value = parseNonEmptyEnvironmentValue(environment[name], name);
    if (value === undefined) {
        throw invalidEnvironmentValue(name);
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

const INVALID_PORT_MESSAGE =
    'Invalid configuration: field "PORT" must be an integer between 1 and 65535.';

function portFromEnvironment(environment: NodeJS.ProcessEnv): number {
    const configured = environment.PORT;
    if (configured === undefined) {
        return DEFAULT_PORT;
    }
    const value = configured.trim();
    if (!/^\d+$/.test(value)) {
        throw new ConfigurationError(INVALID_PORT_MESSAGE);
    }
    const port = Number(value);
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
        throw new ConfigurationError(INVALID_PORT_MESSAGE);
    }
    return port;
}

/** Validates the backend environment before any AWS client or HTTP socket is opened. */
export function loadBackendConfiguration(
    environment: NodeJS.ProcessEnv = process.env,
): Readonly<BackendConfiguration> {
    const cognitoUserPoolId = requiredNonEmptyEnvironmentValue(
        environment,
        "COGNITO_USER_POOL_ID",
    );
    const cognitoClientId = requiredNonEmptyEnvironmentValue(
        environment,
        "COGNITO_CLIENT_ID",
    );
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
        cognito: Object.freeze({
            userPoolId: cognitoUserPoolId,
            clientId: cognitoClientId,
        }),
        ...(onboardSecretArn === undefined ? {} : {onboardSecretArn}),
        ...(iotDataEndpoint === undefined ? {} : {iotDataEndpoint}),
    });
}

export const DEFAULT_AWS_REGION = "eu-west-1";
export const DEFAULT_TELEMETRY_TABLE = "nexpressed-telemetry";
export const DEFAULT_PORT = 3000;

export const BACKEND_CONFIGURATION = Symbol("BACKEND_CONFIGURATION");

export interface CognitoConfiguration {
    readonly userPoolId: string;
    readonly clientId: string;
}

/** Optional S3 telemetry archive queried through Athena. */
export interface TelemetryArchiveConfiguration {
    readonly database: string;
    readonly table: string;
    readonly resultBucket: string;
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
    readonly telemetryArchive?: TelemetryArchiveConfiguration;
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
    | "COGNITO_CLIENT_ID"
    | "TELEMETRY_ARCHIVE_DATABASE"
    | "TELEMETRY_ARCHIVE_TABLE"
    | "TELEMETRY_ARCHIVE_BUCKET";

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

const ARCHIVE_ENVIRONMENT_NAMES = [
    "TELEMETRY_ARCHIVE_DATABASE",
    "TELEMETRY_ARCHIVE_TABLE",
    "TELEMETRY_ARCHIVE_BUCKET",
] as const;

const ARCHIVE_NAME_PATTERN = /^[A-Za-z0-9_.-]+$/;

/**
 * The archive triple is all-or-nothing: a partial configuration is a startup
 * error, a missing one only disables the archive endpoints (503 at request
 * time, like every optional integration).
 */
function telemetryArchiveFromEnvironment(
    environment: NodeJS.ProcessEnv,
): TelemetryArchiveConfiguration | undefined {
    const values = ARCHIVE_ENVIRONMENT_NAMES.map(
        (name) => parseNonEmptyEnvironmentValue(environment[name], name),
    );
    if (values.every((value) => value === undefined)) {
        return undefined;
    }
    const missing = ARCHIVE_ENVIRONMENT_NAMES[
        values.findIndex((value) => value === undefined)
    ];
    if (missing !== undefined) {
        throw new ConfigurationError(
            `Invalid configuration: the telemetry archive requires all of ${ARCHIVE_ENVIRONMENT_NAMES.join(", ")}, but "${missing}" is not set.`,
        );
    }
    for (const [index, name] of ARCHIVE_ENVIRONMENT_NAMES.entries()) {
        if (!ARCHIVE_NAME_PATTERN.test(values[index] as string)) {
            throw new ConfigurationError(
                `Invalid configuration: field "${name}" may only contain letters, digits, underscores, dots and hyphens.`,
            );
        }
    }
    const [database, table, resultBucket] = values as [string, string, string];
    return Object.freeze({database, table, resultBucket});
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
    const telemetryArchive = telemetryArchiveFromEnvironment(environment);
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
        ...(telemetryArchive === undefined ? {} : {telemetryArchive}),
    });
}

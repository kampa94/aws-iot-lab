import {
    AdminGetUserCommand,
    CognitoIdentityProviderClient,
    InitiateAuthCommand,
    type InitiateAuthResponse,
    RespondToAuthChallengeCommand,
    type RespondToAuthChallengeResponse,
    type AuthenticationResultType,
    type AdminGetUserResponse,
} from "@aws-sdk/client-cognito-identity-provider";
import {
    BadRequestException,
    ConflictException,
    Inject,
    Injectable,
    Logger,
    NotFoundException,
    ServiceUnavailableException,
    UnauthorizedException,
} from "@nestjs/common";

import {
    BACKEND_CONFIGURATION,
    BackendConfiguration,
    type CognitoConfiguration,
} from "../config/configuration";
import {
    errorName,
    errorMessage,
    isNamedError,
    NON_ERROR_VALUE_MESSAGE,
} from "../lib/errors";
import {AuthRegistration, type RegisterResult,} from "./auth-registration";
import {decodeIdTokenClaims, groupsFromClaims,} from "./id-token-claims";

export type {RegisterResult} from "./auth-registration";

export interface AuthenticatedUser {
    readonly email: string;
    readonly groups: string[];
}

export interface AuthTokens {
    readonly idToken: string;
    readonly accessToken: string;
    readonly refreshToken: string;
}

/** Shape returned by a completed login, new-password or refresh call. */
export interface LoginResult {
    readonly user: AuthenticatedUser;
    readonly tokens: AuthTokens;
}

/** The seeded admin is created FORCE_CHANGE_PASSWORD: the first login answers with this challenge. */
export interface NewPasswordChallenge {
    readonly challenge: "NEW_PASSWORD_REQUIRED";
    readonly email: string;
    readonly session: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+$/;

@Injectable()
export class AuthService {
    private readonly logger = new Logger(AuthService.name);
    private readonly client: CognitoIdentityProviderClient;
    private readonly registration: AuthRegistration;

    public constructor(
        @Inject(BACKEND_CONFIGURATION)
        private readonly configuration: BackendConfiguration,
    ) {
        this.client = new CognitoIdentityProviderClient({
            region: configuration.region,
        });
        this.registration = new AuthRegistration(
            this.client,
            (error: unknown, mode) => this.translateAuthError(error, mode),
        );
    }

    public async login(
        emailValue: unknown,
        passwordValue: unknown,
    ): Promise<LoginResult | NewPasswordChallenge> {
        const cognito = this.requireCognito();
        const email = this.parseEmail(emailValue);
        const password = this.parseOpaqueString(passwordValue, "password");
        let output: InitiateAuthResponse;
        try {
            output = await this.client.send(
                new InitiateAuthCommand({
                    AuthFlow: "USER_PASSWORD_AUTH",
                    AuthParameters: {USERNAME: email, PASSWORD: password},
                    ClientId: cognito.clientId,
                }),
            );
        } catch (error: unknown) {
            this.translateAuthError(error, "credentials");
        }
        if (output.ChallengeName === "NEW_PASSWORD_REQUIRED") {
            if (output.Session === undefined || output.Session.length === 0) {
                throw new ServiceUnavailableException(
                    "Cognito did not return the challenge session.",
                );
            }
            return {challenge: "NEW_PASSWORD_REQUIRED", email, session: output.Session};
        }
        return this.loginResult(output.AuthenticationResult, "");
    }

    public async completeNewPassword(
        emailValue: unknown,
        sessionValue: unknown,
        newPasswordValue: unknown,
    ): Promise<LoginResult> {
        const cognito = this.requireCognito();
        const email = this.parseEmail(emailValue);
        const session = this.parseOpaqueString(sessionValue, "session");
        const newPassword = this.parseOpaqueString(newPasswordValue, "newPassword");
        let output: RespondToAuthChallengeResponse;
        try {
            output = await this.client.send(
                new RespondToAuthChallengeCommand({
                    ChallengeName: "NEW_PASSWORD_REQUIRED",
                    ClientId: cognito.clientId,
                    Session: session,
                    ChallengeResponses: {USERNAME: email, NEW_PASSWORD: newPassword},
                }),
            );
        } catch (error: unknown) {
            this.translateAuthError(error, "credentials");
        }
        return this.loginResult(output.AuthenticationResult, "");
    }

    public async register(
        emailValue: unknown,
        passwordValue: unknown,
    ): Promise<RegisterResult> {
        const cognito = this.requireCognito();
        const email = this.parseEmail(emailValue);
        const password = this.parseOpaqueString(passwordValue, "password");
        return this.registration.register(cognito, email, password);
    }

    public async refresh(refreshTokenValue: unknown): Promise<LoginResult> {
        const cognito = this.requireCognito();
        const refreshToken = this.parseOpaqueString(refreshTokenValue, "refreshToken");
        let output: InitiateAuthResponse;
        try {
            output = await this.client.send(
                new InitiateAuthCommand({
                    AuthFlow: "REFRESH_TOKEN_AUTH",
                    AuthParameters: {"REFRESH_TOKEN": refreshToken},
                    ClientId: cognito.clientId,
                }),
            );
        } catch (error: unknown) {
            this.translateAuthError(error, "refresh");
        }
        // A refresh call does not rotate the refresh token: echo the input.
        return this.loginResult(output.AuthenticationResult, refreshToken);
    }

    /**
     * Resolves the Cognito sub of the user with the given email; the sub
     * is the value stored in onboard_list.owner and device_ownership.
     */
    public async getUserSubByEmail(emailValue: unknown): Promise<string> {
        const cognito = this.requireCognito();
        const email = this.parseEmail(emailValue);
        let output: AdminGetUserResponse;
        try {
            output = await this.client.send(
                new AdminGetUserCommand({
                    UserPoolId: cognito.userPoolId,
                    Username: email,
                }),
            );
        } catch (error: unknown) {
            if (isNamedError(error, "UserNotFoundException")) {
                throw new NotFoundException(`No Cognito user with email "${email}".`);
            }
            this.translateAuthError(error, "user lookup");
        }
        const attributes = output.UserAttributes ?? [];
        const sub = attributes.find((attribute) => attribute.Name === "sub")?.Value;
        if (sub === undefined || sub.length === 0) {
            throw new ServiceUnavailableException("Cognito user has no sub attribute.");
        }
        return sub;
    }

    private requireCognito(): CognitoConfiguration {
        const cognito = this.configuration.cognito;
        if (cognito === undefined) {
            throw new ServiceUnavailableException(
                "Auth API is disabled: COGNITO_USER_POOL_ID or COGNITO_CLIENT_ID is not configured.",
            );
        }
        return cognito;
    }

    /**
     * Builds the login response. The claims are read without signature
     * verification: Cognito issued the token server-to-server over TLS,
     * incoming tokens are verified by JwtAuthGuard instead.
     */
    private loginResult(
        result: AuthenticationResultType | undefined,
        refreshTokenFallback: string,
    ): LoginResult {
        if (result === undefined
            || result.IdToken === undefined
            || result.AccessToken === undefined
        ) {
            throw new ServiceUnavailableException(
                "Cognito returned an incomplete authentication result.",
            );
        }
        const claims = decodeIdTokenClaims(result.IdToken);
        const email = claims.email;
        if (typeof email !== "string" || email.length === 0) {
            throw new ServiceUnavailableException(
                "Cognito id token has no usable email claim.",
            );
        }
        return {
            user: {email, groups: groupsFromClaims(claims)},
            tokens: {
                idToken: result.IdToken,
                accessToken: result.AccessToken,
                refreshToken: result.RefreshToken ?? refreshTokenFallback,
            },
        };
    }

    private translateAuthError(
        error: unknown,
        mode: "credentials" | "registration" | "refresh" | "user lookup",
    ): never {
        if (
            isNamedError(error, "NotAuthorizedException")
            || isNamedError(error, "UserNotFoundException")
        ) {
            throw new UnauthorizedException(
                mode === "refresh"
                    ? "Invalid or expired refresh token."
                    : "Invalid email or password.",
            );
        }
        if (isNamedError(error, "UserNotConfirmedException")) {
            throw new UnauthorizedException("The user is not confirmed.");
        }
        if (
            isNamedError(error, "InvalidPasswordException")
            || isNamedError(error, "PasswordHistoryPolicyViolationException")
        ) {
            throw new BadRequestException(this.readableMessage(error));
        }
        if (isNamedError(error, "UsernameExistsException")) {
            throw new ConflictException("A user with this email already exists.");
        }
        const name = errorName(error);
        const message = this.readableMessage(error);
        this.logger.error(`Cognito ${mode} failed (${name}): ${message}`);
        throw new ServiceUnavailableException(
            "Cognito authentication is unavailable: the call failed.",
        );
    }

    private parseEmail(value: unknown): string {
        const email = typeof value === "string" ? value.trim() : "";
        if (email.length === 0) {
            throw new BadRequestException("email must be a non-empty string.");
        }
        if (!EMAIL_PATTERN.test(email)) {
            throw new BadRequestException("email must be a valid email address.");
        }
        return email;
    }

    /** Passwords, sessions and refresh tokens are opaque: only non-empty is enforced. */
    private parseOpaqueString(value: unknown, name: string): string {
        if (typeof value !== "string" || value.length === 0) {
            throw new BadRequestException(`${name} must be a non-empty string.`);
        }
        return value;
    }

    private readableMessage(error: unknown): string {
        const message = errorMessage(error);
        return message.length > 0 ? message : NON_ERROR_VALUE_MESSAGE;
    }
}

import {
    AdminAddUserToGroupCommand,
    AdminConfirmSignUpCommand,
    AdminGetUserCommand,
    CognitoIdentityProviderClient,
    InitiateAuthCommand,
    type InitiateAuthResponse,
    RespondToAuthChallengeCommand,
    type RespondToAuthChallengeResponse,
    type AuthenticationResultType,
    type AdminGetUserResponse,
    SignUpCommand,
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

/** Self-service registration outcome: Cognito auto-confirms and adds the group "users". */
export interface RegisterResult {
    readonly email: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+$/;

interface IdTokenClaims {
    readonly sub?: unknown;
    readonly email?: unknown;
    readonly "cognito:groups"?: unknown;
}

function isNamedError(error: unknown, name: string): boolean {
    return error instanceof Error && error.name === name;
}

@Injectable()
export class AuthService {
    private readonly logger = new Logger(AuthService.name);
    private readonly client: CognitoIdentityProviderClient;

    public constructor(
        @Inject(BACKEND_CONFIGURATION)
        private readonly configuration: BackendConfiguration,
    ) {
        this.client = new CognitoIdentityProviderClient({
            region: configuration.region,
        });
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
        try {
            await this.client.send(
                new SignUpCommand({
                    ClientId: cognito.clientId,
                    Username: email,
                    Password: password,
                    UserAttributes: [{Name: "email", Value: email}],
                }),
            );
        } catch (signUpError: unknown) {
            if (!isNamedError(signUpError, "UsernameExistsException")) {
                this.translateAuthError(signUpError, "registration");
            }
            // Idempotent retry: a previous attempt may have created the
            // user but failed before the auto-confirm step, leaving it
            // UNCONFIRMED and every retry stuck on the 409. Completing
            // confirm + group below lets the retry succeed with the same
            // 201; an already active user keeps the duplicate 409.
            let user: AdminGetUserResponse;
            try {
                user = await this.client.send(
                    new AdminGetUserCommand({
                        UserPoolId: cognito.userPoolId,
                        Username: email,
                    }),
                );
            } catch (lookupError: unknown) {
                // Defensive only: cannot normally happen right after
                // UsernameExistsException; the shared mapping decides.
                this.translateAuthError(lookupError, "registration");
            }
            if (user.UserStatus !== "UNCONFIRMED") {
                this.translateAuthError(signUpError, "registration");
            }
        }
        // Sandbox shortcut: confirm immediately so the registration flow
        // does not depend on SES (without a verified identity Cognito
        // never sends the email). In production the user confirms the
        // account through the code sent by email instead.
        try {
            await this.client.send(
                new AdminConfirmSignUpCommand({
                    UserPoolId: cognito.userPoolId,
                    Username: email,
                }),
            );
            await this.client.send(
                new AdminAddUserToGroupCommand({
                    UserPoolId: cognito.userPoolId,
                    Username: email,
                    GroupName: "users",
                }),
            );
        } catch (error: unknown) {
            this.translateAuthError(error, "registration");
        }
        return {email};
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
        const claims = this.decodeIdTokenClaims(result.IdToken);
        const email = claims.email;
        if (typeof email !== "string" || email.length === 0) {
            throw new ServiceUnavailableException(
                "Cognito id token has no usable email claim.",
            );
        }
        const groupsClaim = claims["cognito:groups"];
        const groups = Array.isArray(groupsClaim)
            ? groupsClaim.filter((group): group is string => typeof group === "string")
            : [];
        return {
            user: {email, groups},
            tokens: {
                idToken: result.IdToken,
                accessToken: result.AccessToken,
                refreshToken: result.RefreshToken ?? refreshTokenFallback,
            },
        };
    }

    private decodeIdTokenClaims(idToken: string): IdTokenClaims {
        const payload = idToken.split(".")[1];
        if (payload === undefined) {
            throw new ServiceUnavailableException("Cognito id token is malformed.");
        }
        let claims: unknown;
        try {
            claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as unknown;
        } catch {
            throw new ServiceUnavailableException(
                "Cognito id token payload is not valid JSON.",
            );
        }
        return claims as IdTokenClaims;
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
        const name = error instanceof Error ? error.name : "UnknownError";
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
        return error instanceof Error && error.message.length > 0
            ? error.message
            : "A non-error value was thrown.";
    }
}

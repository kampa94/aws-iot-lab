import "reflect-metadata";

import assert from "node:assert/strict";
import {test} from "node:test";

import {
    AdminAddUserToGroupCommand,
    AdminConfirmSignUpCommand,
    AdminGetUserCommand,
    InitiateAuthCommand,
    RespondToAuthChallengeCommand,
    SignUpCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import {
    BadRequestException,
    ConflictException,
    type ExecutionContext,
    ForbiddenException,
    Logger,
    NotFoundException,
    ServiceUnavailableException,
    UnauthorizedException,
} from "@nestjs/common";
import {Reflector} from "@nestjs/core";

import {AuthService} from "../src/auth/auth.service";
import type {AuthUser} from "../src/auth/request-user";
import {ROLES_METADATA} from "../src/auth/roles.decorator";
import {RolesGuard} from "../src/auth/roles.guard";
import type {BackendConfiguration} from "../src/config/configuration";
import {
    ConfigurationError,
    loadBackendConfiguration,
} from "../src/config/configuration";

Logger.overrideLogger(false);

const baseConfiguration: BackendConfiguration = Object.freeze({
    region: "eu-west-1",
    telemetryTable: "nexpressed-telemetry",
    port: 3000,
    cognito: Object.freeze({
        userPoolId: "eu-west-1_TEST",
        clientId: "test-client",
    }),
});

const disabledConfiguration: BackendConfiguration = Object.freeze({
    region: "eu-west-1",
    telemetryTable: "nexpressed-telemetry",
    port: 3000,
});

const email = "owner@example.com";
const sub = "9d0c0f16-8e9a-4f2d-a1b2-c3d4e5f60718";

function fakeIdToken(claims: Record<string, unknown>): string {
    return `fake-header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.fake-signature`;
}

/** Replaces the real SDK client send with a scripted handler. */
function stubCognito(
    service: AuthService,
    handler: (command: unknown) => Promise<Record<string, unknown>>,
): unknown[] {
    const commands: unknown[] = [];
    const internal = service as unknown as {
        client: {send: (command: unknown) => Promise<Record<string, unknown>>};
    };
    internal.client.send = async (command) => {
        commands.push(command);
        return handler(command);
    };
    return commands;
}

function namedError(name: string, message: string): Error {
    return Object.assign(new Error(message), {name});
}

test("loadBackendConfiguration fails fast without Cognito settings", () => {
    assert.throws(
        () => loadBackendConfiguration({}),
        (error: unknown) =>
            error instanceof ConfigurationError
            && /COGNITO_USER_POOL_ID/.test(error.message),
    );
    assert.throws(
        () => loadBackendConfiguration({COGNITO_USER_POOL_ID: "eu-west-1_TEST"}),
        (error: unknown) =>
            error instanceof ConfigurationError
            && /COGNITO_CLIENT_ID/.test(error.message),
    );
    for (const blank of ["", "   "]) {
        assert.throws(
            () => loadBackendConfiguration({
                COGNITO_USER_POOL_ID: blank,
                COGNITO_CLIENT_ID: "test-client",
            }),
            ConfigurationError,
        );
    }
    const configuration = loadBackendConfiguration({
        COGNITO_USER_POOL_ID: " eu-west-1_TEST ",
        COGNITO_CLIENT_ID: " test-client ",
    });
    assert.deepEqual(configuration.cognito, {
        userPoolId: "eu-west-1_TEST",
        clientId: "test-client",
    });
});

test("the telemetry archive environment triple is all-or-nothing", () => {
    assert.equal(
        loadBackendConfiguration({
            COGNITO_USER_POOL_ID: "pool",
            COGNITO_CLIENT_ID: "client",
        }).telemetryArchive,
        undefined,
    );
    const configured = loadBackendConfiguration({
        COGNITO_USER_POOL_ID: "pool",
        COGNITO_CLIENT_ID: "client",
        TELEMETRY_ARCHIVE_DATABASE: "nexpressed_telemetry_archive",
        TELEMETRY_ARCHIVE_TABLE: "telemetry",
        TELEMETRY_ARCHIVE_BUCKET: "nexpressed-telemetry-archive-1",
    });
    assert.deepEqual(configured.telemetryArchive, {
        database: "nexpressed_telemetry_archive",
        table: "telemetry",
        resultBucket: "nexpressed-telemetry-archive-1",
    });
    assert.throws(
        () =>
            loadBackendConfiguration({
                COGNITO_USER_POOL_ID: "pool",
                COGNITO_CLIENT_ID: "client",
                TELEMETRY_ARCHIVE_DATABASE: "nexpressed_telemetry_archive",
            }),
        (error: unknown) =>
            error instanceof ConfigurationError
            && /TELEMETRY_ARCHIVE_TABLE/.test(error.message),
    );
    assert.throws(
        () =>
            loadBackendConfiguration({
                COGNITO_USER_POOL_ID: "pool",
                COGNITO_CLIENT_ID: "client",
                TELEMETRY_ARCHIVE_DATABASE: "bad name",
                TELEMETRY_ARCHIVE_TABLE: "telemetry",
                TELEMETRY_ARCHIVE_BUCKET: "bucket",
            }),
        (error: unknown) =>
            error instanceof ConfigurationError
            && /TELEMETRY_ARCHIVE_DATABASE/.test(error.message),
    );
});

test("AuthService login exchanges credentials for the Cognito tokens", async () => {
    const service = new AuthService(baseConfiguration);
    const idToken = fakeIdToken({sub, email, "cognito:groups": ["users"]});
    const commands = stubCognito(service, async (command) => {
        assert.ok(command instanceof InitiateAuthCommand);
        return {
            AuthenticationResult: {
                IdToken: idToken,
                AccessToken: "access-token",
                RefreshToken: "refresh-token",
            },
        };
    });

    assert.deepEqual(await service.login(email, "secret pw"), {
        user: {email, groups: ["users"]},
        tokens: {
            idToken,
            accessToken: "access-token",
            refreshToken: "refresh-token",
        },
    });
    const command = commands[0] as InitiateAuthCommand;
    assert.equal(command.input.AuthFlow, "USER_PASSWORD_AUTH");
    assert.deepEqual(command.input.AuthParameters, {
        USERNAME: email,
        PASSWORD: "secret pw",
    });
    assert.equal(command.input.ClientId, "test-client");
});

test("AuthService login answers the NEW_PASSWORD_REQUIRED challenge", async () => {
    const service = new AuthService(baseConfiguration);
    stubCognito(service, async (command) => {
        assert.ok(command instanceof InitiateAuthCommand);
        return {ChallengeName: "NEW_PASSWORD_REQUIRED", Session: "challenge-session"};
    });

    assert.deepEqual(await service.login(email, "temp pw"), {
        challenge: "NEW_PASSWORD_REQUIRED",
        email,
        session: "challenge-session",
    });
});

test("AuthService login maps Cognito auth failures to readable errors", async () => {
    for (const error of [
        namedError("NotAuthorizedException", "Incorrect username or password."),
        namedError("UserNotFoundException", "User does not exist."),
    ]) {
        const service = new AuthService(baseConfiguration);
        stubCognito(service, async () => {
            throw error;
        });
        await assert.rejects(
            () => service.login(email, "wrong"),
            (caught: unknown) =>
                caught instanceof UnauthorizedException
                && caught.message === "Invalid email or password.",
        );
    }

    const unconfirmed = new AuthService(baseConfiguration);
    stubCognito(unconfirmed, async () => {
        throw namedError("UserNotConfirmedException", "User is not confirmed.");
    });
    await assert.rejects(
        () => unconfirmed.login(email, "pw"),
        (caught: unknown) =>
            caught instanceof UnauthorizedException && /not confirmed/.test(caught.message),
    );

    const broken = new AuthService(baseConfiguration);
    stubCognito(broken, async () => {
        throw namedError("InternalErrorException", "boom");
    });
    await assert.rejects(
        () => broken.login(email, "pw"),
        ServiceUnavailableException,
    );
});

test("AuthService login validates the request body", async () => {
    const service = new AuthService(baseConfiguration);
    stubCognito(service, async () => {
        throw new Error("unreachable");
    });
    for (const invalid of [undefined, 42, "", "not-an-email"]) {
        await assert.rejects(() => service.login(invalid, "pw"), BadRequestException);
    }
    await assert.rejects(() => service.login(email, undefined), BadRequestException);
    await assert.rejects(() => service.login(email, ""), BadRequestException);
});

test("AuthService without Cognito config answers 503", async () => {
    const service = new AuthService(disabledConfiguration);
    stubCognito(service, async () => {
        throw new Error("unreachable");
    });
    await assert.rejects(
        () => service.login(email, "pw"),
        (error: unknown) =>
            error instanceof ServiceUnavailableException
            && /COGNITO/.test(error.message),
    );
});

test("AuthService new-password completes the challenge and returns the tokens", async () => {
    const service = new AuthService(baseConfiguration);
    const idToken = fakeIdToken({sub, email, "cognito:groups": ["admins"]});
    const commands = stubCognito(service, async (command) => {
        assert.ok(command instanceof RespondToAuthChallengeCommand);
        return {
            AuthenticationResult: {
                IdToken: idToken,
                AccessToken: "access-token",
                RefreshToken: "refresh-token",
            },
        };
    });

    assert.deepEqual(
        await service.completeNewPassword(email, "challenge-session", "NewPass123!"),
        {
            user: {email, groups: ["admins"]},
            tokens: {
                idToken,
                accessToken: "access-token",
                refreshToken: "refresh-token",
            },
        },
    );
    const command = commands[0] as RespondToAuthChallengeCommand;
    assert.equal(command.input.ChallengeName, "NEW_PASSWORD_REQUIRED");
    assert.equal(command.input.Session, "challenge-session");
    assert.deepEqual(command.input.ChallengeResponses, {
        USERNAME: email,
        NEW_PASSWORD: "NewPass123!",
    });
    assert.equal(command.input.ClientId, "test-client");
});

test("AuthService new-password maps a weak password to a readable 400", async () => {
    const service = new AuthService(baseConfiguration);
    stubCognito(service, async () => {
        throw namedError(
            "InvalidPasswordException",
            "Password did not conform with policy: Password not long enough",
        );
    });
    await assert.rejects(
        () => service.completeNewPassword(email, "session", "short"),
        (error: unknown) =>
            error instanceof BadRequestException
            && /not long enough/.test(error.message),
    );
});

test("AuthService register signs up, auto-confirms and joins the users group", async () => {
    const service = new AuthService(baseConfiguration);
    const commands = stubCognito(service, async (command) => {
        assert.ok(
            command instanceof SignUpCommand
            || command instanceof AdminConfirmSignUpCommand
            || command instanceof AdminAddUserToGroupCommand,
        );
        return {};
    });

    assert.deepEqual(await service.register(email, "NewPass123!"), {email});
    assert.ok(commands[0] instanceof SignUpCommand);
    assert.ok(commands[1] instanceof AdminConfirmSignUpCommand);
    assert.ok(commands[2] instanceof AdminAddUserToGroupCommand);

    const signUp = commands[0] as SignUpCommand;
    assert.equal(signUp.input.Username, email);
    assert.equal(signUp.input.Password, "NewPass123!");
    assert.deepEqual(signUp.input.UserAttributes, [{Name: "email", Value: email}]);

    const confirm = commands[1] as AdminConfirmSignUpCommand;
    assert.equal(confirm.input.UserPoolId, "eu-west-1_TEST");
    assert.equal(confirm.input.Username, email);

    const addToGroup = commands[2] as AdminAddUserToGroupCommand;
    assert.equal(addToGroup.input.GroupName, "users");
    assert.equal(addToGroup.input.Username, email);
});

test("AuthService register recovers an UNCONFIRMED duplicate as an idempotent retry", async () => {
    const service = new AuthService(baseConfiguration);
    const commands = stubCognito(service, async (command) => {
        if (command instanceof SignUpCommand) {
            throw namedError("UsernameExistsException", "User already exists");
        }
        assert.ok(
            command instanceof AdminGetUserCommand
            || command instanceof AdminConfirmSignUpCommand
            || command instanceof AdminAddUserToGroupCommand,
        );
        return command instanceof AdminGetUserCommand ? {UserStatus: "UNCONFIRMED"} : {};
    });

    assert.deepEqual(await service.register(email, "NewPass123!"), {email});
    assert.ok(commands[0] instanceof SignUpCommand);
    assert.ok(commands[1] instanceof AdminGetUserCommand);
    const lookup = commands[1] as AdminGetUserCommand;
    assert.equal(lookup.input.UserPoolId, "eu-west-1_TEST");
    assert.equal(lookup.input.Username, email);
    assert.ok(commands[2] instanceof AdminConfirmSignUpCommand);
    assert.ok(commands[3] instanceof AdminAddUserToGroupCommand);
    const addToGroup = commands[3] as AdminAddUserToGroupCommand;
    assert.equal(addToGroup.input.GroupName, "users");
    assert.equal(addToGroup.input.Username, email);
});

test("AuthService register maps a duplicate email to 409", async () => {
    const service = new AuthService(baseConfiguration);
    stubCognito(service, async (command) => {
        if (command instanceof SignUpCommand) {
            throw namedError("UsernameExistsException", "User already exists");
        }
        assert.ok(command instanceof AdminGetUserCommand);
        return {UserStatus: "CONFIRMED"};
    });
    await assert.rejects(
        () => service.register(email, "NewPass123!"),
        (error: unknown) =>
            error instanceof ConflictException
            && /already exists/.test(error.message),
    );
});

test("AuthService refresh rotates the tokens and echoes the refresh token", async () => {
    const service = new AuthService(baseConfiguration);
    const idToken = fakeIdToken({sub, email, "cognito:groups": ["users"]});
    const commands = stubCognito(service, async (command) => {
        assert.ok(command instanceof InitiateAuthCommand);
        return {
            AuthenticationResult: {
                IdToken: idToken,
                AccessToken: "access-token-2",
            },
        };
    });

    assert.deepEqual(await service.refresh("refresh-token"), {
        user: {email, groups: ["users"]},
        tokens: {
            idToken,
            accessToken: "access-token-2",
            refreshToken: "refresh-token",
        },
    });
    const command = commands[0] as InitiateAuthCommand;
    assert.equal(command.input.AuthFlow, "REFRESH_TOKEN_AUTH");
    assert.deepEqual(command.input.AuthParameters, {"REFRESH_TOKEN": "refresh-token"});
});

test("AuthService refresh maps a stale token to a readable 401", async () => {
    const service = new AuthService(baseConfiguration);
    stubCognito(service, async () => {
        throw namedError("NotAuthorizedException", "Invalid Refresh Token");
    });
    await assert.rejects(
        () => service.refresh("stale"),
        (caught: unknown) =>
            caught instanceof UnauthorizedException
            && caught.message === "Invalid or expired refresh token.",
    );
});

test("AuthService getUserSubByEmail resolves the sub with AdminGetUser", async () => {
    const service = new AuthService(baseConfiguration);
    const commands = stubCognito(service, async (command) => {
        assert.ok(command instanceof AdminGetUserCommand);
        return {UserAttributes: [{Name: "email", Value: email}, {Name: "sub", Value: sub}]};
    });

    assert.equal(await service.getUserSubByEmail(email), sub);
    const command = commands[0] as AdminGetUserCommand;
    assert.equal(command.input.UserPoolId, "eu-west-1_TEST");
    assert.equal(command.input.Username, email);
});

test("AuthService getUserSubByEmail maps an unknown email to 404", async () => {
    const service = new AuthService(baseConfiguration);
    stubCognito(service, async () => {
        throw namedError("UserNotFoundException", "User not found");
    });
    await assert.rejects(
        () => service.getUserSubByEmail("ghost@example.com"),
        (caught: unknown) =>
            caught instanceof NotFoundException
            && /ghost@example.com/.test(caught.message),
    );
    await assert.rejects(
        () => service.getUserSubByEmail("not-an-email"),
        BadRequestException,
    );
});

function rolesContext(user: AuthUser | undefined, handler: unknown): ExecutionContext {
    const request: {user?: AuthUser} = user === undefined ? {} : {user};
    const context = {
        getHandler: () => handler,
        getClass: () => class Empty {
        },
        switchToHttp: () => ({getRequest: () => request}),
    };
    return context as unknown as ExecutionContext;
}

test("RolesGuard checks the declared roles against the Cognito groups", () => {
    const guard = new RolesGuard(new Reflector());
    const adminOnly = () => undefined;
    Reflect.defineMetadata(ROLES_METADATA, ["admins"], adminOnly);

    const admin: AuthUser = {sub, email, groups: ["admins"]};
    const user: AuthUser = {sub, email, groups: ["users"]};

    assert.equal(guard.canActivate(rolesContext(admin, adminOnly)), true);
    assert.throws(
        () => guard.canActivate(rolesContext(user, adminOnly)),
        (error: unknown) =>
            error instanceof ForbiddenException
            && /missing a required role/.test(error.message),
    );
    assert.throws(
        () => guard.canActivate(rolesContext(undefined, adminOnly)),
        UnauthorizedException,
    );

    const unannotated = () => undefined;
    assert.equal(guard.canActivate(rolesContext(user, unannotated)), true);
});

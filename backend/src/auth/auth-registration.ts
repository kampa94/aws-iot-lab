import {
    AdminAddUserToGroupCommand,
    AdminConfirmSignUpCommand,
    AdminGetUserCommand,
    CognitoIdentityProviderClient,
    SignUpCommand,
    type AdminGetUserResponse,
} from "@aws-sdk/client-cognito-identity-provider";

import type {CognitoConfiguration} from "../config/configuration";
import {isNamedError} from "../lib/errors";

/** Self-service registration outcome: Cognito auto-confirms and adds the group "users". */
export interface RegisterResult {
    readonly email: string;
}

export type AuthErrorTranslator = (
    error: unknown,
    mode: "credentials" | "registration" | "refresh" | "user lookup",
) => never;

/** Cognito registration flow: SignUp with idempotent retry, then confirm + group. */
export class AuthRegistration {
    public constructor(
        private readonly client: CognitoIdentityProviderClient,
        private readonly translateAuthError: AuthErrorTranslator,
    ) {
    }

    public async register(
        cognito: CognitoConfiguration,
        email: string,
        password: string,
    ): Promise<RegisterResult> {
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
}

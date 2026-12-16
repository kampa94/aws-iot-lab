import {Body, Controller, HttpCode, HttpStatus, Post} from "@nestjs/common";

import type {LoginResult, NewPasswordChallenge, RegisterResult} from "./auth.service";
import {AuthService} from "./auth.service";

/** Public Cognito proxy routes; every other route requires a Bearer id token. */
@Controller("auth")
export class AuthController {
    public constructor(private readonly auth: AuthService) {
    }

    @Post("login")
    public login(
        @Body("email") email: unknown,
        @Body("password") password: unknown,
    ): Promise<LoginResult | NewPasswordChallenge> {
        return this.auth.login(email, password);
    }

    @Post("new-password")
    public newPassword(
        @Body("email") email: unknown,
        @Body("session") session: unknown,
        @Body("newPassword") newPassword: unknown,
    ): Promise<LoginResult> {
        return this.auth.completeNewPassword(email, session, newPassword);
    }

    @Post("register")
    @HttpCode(HttpStatus.CREATED)
    public register(
        @Body("email") email: unknown,
        @Body("password") password: unknown,
    ): Promise<RegisterResult> {
        return this.auth.register(email, password);
    }

    @Post("refresh")
    public refresh(
        @Body("refreshToken") refreshToken: unknown,
    ): Promise<LoginResult> {
        return this.auth.refresh(refreshToken);
    }
}

import {Global, Module} from "@nestjs/common";

import {AuthController} from "./auth.controller";
import {AuthService} from "./auth.service";
import {JwtAuthGuard} from "./jwt-auth.guard";
import {RolesGuard} from "./roles.guard";

/**
 * Authentication: public Cognito proxy routes, the shared JwtAuthGuard
 * and the RolesGuard. BACKEND_CONFIGURATION is resolved from the global
 * DynamoModule export.
 */
@Global()
@Module({
    controllers: [AuthController],
    providers: [AuthService, JwtAuthGuard, RolesGuard],
    exports: [AuthService, JwtAuthGuard, RolesGuard],
})
export class AuthModule {
}

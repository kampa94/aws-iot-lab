import {
    CanActivate,
    type ExecutionContext,
    ForbiddenException,
    Injectable,
    UnauthorizedException,
} from "@nestjs/common";
import {Reflector} from "@nestjs/core";

import type {AuthUser} from "./request-user";
import {ROLES_METADATA} from "./roles.decorator";

/**
 * Checks the Cognito groups of the authenticated user against the roles
 * declared with @Roles. Without role metadata the guard allows the request;
 * it expects JwtAuthGuard to have run first.
 */
@Injectable()
export class RolesGuard implements CanActivate {
    public constructor(private readonly reflector: Reflector) {
    }

    public canActivate(context: ExecutionContext): boolean {
        const required = this.reflector.getAllAndOverride<string[]>(
            ROLES_METADATA,
            [context.getHandler(), context.getClass()],
        );
        if (required === undefined || required.length === 0) {
            return true;
        }
        const request: {user?: AuthUser} = context.switchToHttp().getRequest();
        const user = request.user;
        if (user === undefined) {
            throw new UnauthorizedException("No authenticated user on the request.");
        }
        if (!required.some((role) => user.groups.includes(role))) {
            throw new ForbiddenException("The current user is missing a required role.");
        }
        return true;
    }
}

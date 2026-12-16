import {
    createParamDecorator,
    type ExecutionContext,
    UnauthorizedException,
} from "@nestjs/common";

import type {AuthUser} from "./request-user";

/** Reads the authenticated user attached to the request by JwtAuthGuard. */
export const CurrentUser = createParamDecorator(
    (_data: unknown, context: ExecutionContext): AuthUser => {
        const request: {user?: AuthUser} = context.switchToHttp().getRequest();
        const user = request.user;
        if (user === undefined) {
            throw new UnauthorizedException("No authenticated user on the request.");
        }
        return user;
    },
);

import {
    CanActivate,
    type ExecutionContext,
    ForbiddenException,
    Injectable,
    UnauthorizedException,
} from "@nestjs/common";

import type {AuthUser} from "../auth/request-user";
import {OwnershipService} from "./ownership.service";

/**
 * Admins pass; every other user needs a device_ownership row whose
 * user_sub matches the Cognito sub on the request. Expects
 * JwtAuthGuard to have run first.
 */
@Injectable()
export class DeviceOwnershipGuard implements CanActivate {
    public constructor(private readonly ownership: OwnershipService) {
    }

    public async canActivate(context: ExecutionContext): Promise<boolean> {
        const request: {params?: {deviceId?: unknown}, user?: AuthUser} =
            context.switchToHttp().getRequest();
        const user = request.user;
        if (user === undefined) {
            throw new UnauthorizedException("No authenticated user on the request.");
        }
        if (user.groups.includes("admins")) {
            return true;
        }
        const owner = await this.ownership.getOwner(request.params?.deviceId);
        if (owner !== user.sub) {
            throw new ForbiddenException(
                "The current user does not own the requested device.",
            );
        }
        return true;
    }
}

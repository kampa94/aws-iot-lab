import {timingSafeEqual} from "node:crypto";

import {
    CanActivate,
    type ExecutionContext,
    Inject,
    Injectable,
    ServiceUnavailableException,
    UnauthorizedException,
} from "@nestjs/common";

import {BACKEND_CONFIGURATION, BackendConfiguration,} from "../config/configuration";

const ADMIN_KEY_HEADER = "x-admin-key";

function sameKey(provided: string, expected: string): boolean {
    const providedBuffer = Buffer.from(provided);
    const expectedBuffer = Buffer.from(expected);
    return (
        providedBuffer.length === expectedBuffer.length
        && timingSafeEqual(providedBuffer, expectedBuffer)
    );
}

/**
 * Guards the onboard-list routes: without ADMIN_KEY the API answers 503,
 * with a missing or wrong X-Admin-Key header it answers 401.
 */
@Injectable()
export class AdminKeyGuard implements CanActivate {
    public constructor(
        @Inject(BACKEND_CONFIGURATION)
        private readonly configuration: BackendConfiguration,
    ) {
    }

    public canActivate(context: ExecutionContext): boolean {
        const adminKey = this.configuration.adminKey;
        if (adminKey === undefined) {
            throw new ServiceUnavailableException(
                "Onboard list API is disabled: ADMIN_KEY is not configured.",
            );
        }
        const request: {header: (name: string) => string | undefined} =
            context.switchToHttp().getRequest();
        const provided = request.header(ADMIN_KEY_HEADER);
        if (typeof provided !== "string" || !sameKey(provided, adminKey)) {
            throw new UnauthorizedException("Invalid or missing X-Admin-Key header.");
        }
        return true;
    }
}

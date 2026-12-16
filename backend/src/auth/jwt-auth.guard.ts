import {
    CanActivate,
    type ExecutionContext,
    Inject,
    Injectable,
    ServiceUnavailableException,
    UnauthorizedException,
} from "@nestjs/common";
import {CognitoJwtVerifier} from "aws-jwt-verify";

import {
    BACKEND_CONFIGURATION,
    BackendConfiguration,
    type CognitoConfiguration,
} from "../config/configuration";
import type {AuthUser} from "./request-user";

const BEARER_PREFIX = "Bearer ";

export interface JwtVerifierLike {
    verify(idToken: string): Promise<unknown>;
}

interface VerifiedIdTokenClaims {
    readonly sub?: unknown;
    readonly email?: unknown;
    readonly "cognito:groups"?: unknown;
}

/**
 * Guards the authenticated routes: without Cognito configuration the API
 * answers 503, with a missing or invalid Bearer id token it answers 401.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
    private verifier: JwtVerifierLike | undefined;

    public constructor(
        @Inject(BACKEND_CONFIGURATION)
        private readonly configuration: BackendConfiguration,
    ) {
    }

    public async canActivate(context: ExecutionContext): Promise<boolean> {
        const cognito = this.configuration.cognito;
        if (cognito === undefined) {
            throw new ServiceUnavailableException(
                "Auth API is disabled: COGNITO_USER_POOL_ID or COGNITO_CLIENT_ID is not configured.",
            );
        }
        const request: {headers: {authorization?: string}, user?: AuthUser} =
            context.switchToHttp().getRequest();
        const header = request.headers.authorization;
        if (typeof header !== "string" || !header.startsWith(BEARER_PREFIX)) {
            throw new UnauthorizedException("Invalid or missing Bearer token.");
        }
        const idToken = header.slice(BEARER_PREFIX.length).trim();
        if (idToken.length === 0) {
            throw new UnauthorizedException("Invalid or missing Bearer token.");
        }
        this.verifier ??= this.createVerifier(cognito);
        let claims: VerifiedIdTokenClaims;
        try {
            claims = (await this.verifier.verify(idToken)) as VerifiedIdTokenClaims;
        } catch {
            throw new UnauthorizedException("Invalid or expired Bearer token.");
        }
        if (typeof claims.sub !== "string" || claims.sub.length === 0) {
            throw new UnauthorizedException("Invalid or expired Bearer token.");
        }
        request.user = {
            sub: claims.sub,
            ...(typeof claims.email === "string" ? {email: claims.email} : {}),
            groups: Array.isArray(claims["cognito:groups"])
                ? claims["cognito:groups"].filter(
                    (group): group is string => typeof group === "string",
                )
                : [],
        };
        return true;
    }

    protected createVerifier(cognito: CognitoConfiguration): JwtVerifierLike {
        const verifier = CognitoJwtVerifier.create({
            userPoolId: cognito.userPoolId,
            clientId: cognito.clientId,
            tokenUsage: "id",
        });
        // The library type makes the second verify argument conditional:
        // user pool, client id and token use are already bound above.
        const verify = verifier.verify.bind(verifier) as
            (jwt: string) => Promise<unknown>;
        return {verify};
    }
}

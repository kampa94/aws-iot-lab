import {ServiceUnavailableException,} from "@nestjs/common";

export interface IdTokenClaims {
    readonly sub?: unknown;
    readonly email?: unknown;
    readonly "cognito:groups"?: unknown;
}

/**
 * Reads the id token payload without signature verification: Cognito issued
 * the token server-to-server over TLS, incoming tokens are verified by
 * JwtAuthGuard instead.
 */
export function decodeIdTokenClaims(idToken: string): IdTokenClaims {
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

/** String groups from the cognito:groups claim; every other value is empty. */
export function groupsFromClaims(claims: IdTokenClaims): string[] {
    const groupsClaim = claims["cognito:groups"];
    return Array.isArray(groupsClaim)
        ? groupsClaim.filter((group): group is string => typeof group === "string")
        : [];
}

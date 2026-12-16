/** Authenticated caller attached to the request by JwtAuthGuard. */
export interface AuthUser {
    readonly sub: string;
    readonly email?: string;
    readonly groups: readonly string[];
}

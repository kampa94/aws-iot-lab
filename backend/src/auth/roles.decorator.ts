import {SetMetadata} from "@nestjs/common";

export const ROLES_METADATA = "roles";

/** Declares the Cognito groups allowed on a route; consumed by RolesGuard. */
export const Roles = (...roles: readonly string[]) => SetMetadata(ROLES_METADATA, roles);

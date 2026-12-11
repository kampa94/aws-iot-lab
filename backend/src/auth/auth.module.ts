import {Global, Module} from "@nestjs/common";

import {AdminKeyGuard} from "./admin-key.guard";

/**
 * Shared guard for admin-only routes. The guard itself resolves
 * BACKEND_CONFIGURATION from the global DynamoModule export.
 */
@Global()
@Module({
    providers: [AdminKeyGuard],
    exports: [AdminKeyGuard],
})
export class AuthModule {
}

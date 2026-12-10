import "reflect-metadata";

import {NestFactory} from "@nestjs/core";

import {AppModule} from "./app.module";
import {loadBackendConfiguration} from "./config/configuration";

async function bootstrap(): Promise<void> {
    const configuration = loadBackendConfiguration();
    const app = await NestFactory.create(AppModule.forRoot(configuration));
    app.enableShutdownHooks();
    await app.listen(configuration.port);
}

void bootstrap().catch((error: unknown) => {
    if (error instanceof Error) {
        console.error(`Backend startup failed (${error.name}): ${error.message}`);
    } else {
        console.error("Backend startup failed.");
    }
    process.exitCode = 1;
});

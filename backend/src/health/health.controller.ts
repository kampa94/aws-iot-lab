import {Controller, Get, ServiceUnavailableException,} from "@nestjs/common";

import {DynamoError, DynamoService} from "../dynamo/dynamo.service";

/** Body of the readiness endpoint: every dependency check is reported. */
export interface HealthDetails {
    readonly status: "ok";
    readonly checks: {
        readonly dynamodb: "ok";
    };
}

/**
 * Liveness is on `/health` and touches no dependency: the frontend pill
 * reflects the process itself. Readiness is on `/health/details`.
 */
@Controller()
export class HealthController {
    public constructor(private readonly dynamo: DynamoService) {
    }

    @Get("health")
    public health(): { status: "ok" } {
        return {status: "ok"};
    }

    @Get("health/details")
    public async details(): Promise<HealthDetails> {
        try {
            await this.dynamo.describeTable();
        } catch (error: unknown) {
            this.translate(error);
        }
        return {status: "ok", checks: {dynamodb: "ok"}};
    }

    /** Single translation point from the DynamoDB errors to HTTP. */
    private translate(error: unknown): never {
        if (error instanceof DynamoError) {
            throw new ServiceUnavailableException(error.message);
        }
        throw error;
    }
}

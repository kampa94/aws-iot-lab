import {Controller, Get} from "@nestjs/common";

import {DynamoService} from "../dynamo/dynamo.service";

@Controller()
export class HealthController {
    public constructor(private readonly dynamo: DynamoService) {
    }

    @Get("health")
    public async health(): Promise<{ status: "ok" }> {
        await this.dynamo.describeTable();
        return {status: "ok"};
    }
}

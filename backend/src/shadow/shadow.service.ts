import {
    Inject,
    Injectable,
    NotFoundException,
    ServiceUnavailableException,
} from "@nestjs/common";

import {validateRequest} from "../lib/http-validation";
import {parseDeviceId} from "../lib/validate";
import {parseDesiredState} from "./desired-state";
import {
    type ShadowDataClient,
    ShadowError,
    ShadowNotFoundError,
    SHADOW_DATA_CLIENT,
    type ShadowView,
} from "./shadow-data.client";

@Injectable()
export class ShadowService {
    public constructor(
        @Inject(SHADOW_DATA_CLIENT) private readonly data: ShadowDataClient,
    ) {
    }

    public async shadow(deviceIdValue: unknown): Promise<ShadowView> {
        const deviceId = validateRequest(() => parseDeviceId(deviceIdValue));
        try {
            return await this.data.getShadow(deviceId);
        } catch (error: unknown) {
            this.translate(error);
        }
    }

    public async updateDesired(
        deviceIdValue: unknown,
        desiredValue: unknown,
    ): Promise<ShadowView> {
        const deviceId = validateRequest(() => parseDeviceId(deviceIdValue));
        const desired = validateRequest(() => parseDesiredState(desiredValue));
        try {
            return await this.data.updateShadow(deviceId, desired);
        } catch (error: unknown) {
            this.translate(error);
        }
    }

    /** Single translation point from the shadow client errors to HTTP. */
    private translate(error: unknown): never {
        if (error instanceof ShadowNotFoundError) {
            throw new NotFoundException(error.message);
        }
        if (error instanceof ShadowError) {
            throw new ServiceUnavailableException(error.message);
        }
        throw error;
    }
}

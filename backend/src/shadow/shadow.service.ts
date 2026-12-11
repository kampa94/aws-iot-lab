import {
    BadRequestException,
    Inject,
    Injectable,
    NotFoundException,
    ServiceUnavailableException,
} from "@nestjs/common";

import {parseDeviceId, ValidationError} from "../lib/validate";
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
        const deviceId = this.parseDeviceId(deviceIdValue);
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
        const deviceId = this.parseDeviceId(deviceIdValue);
        const desired = this.parse(desiredValue);
        try {
            return await this.data.updateShadow(deviceId, desired);
        } catch (error: unknown) {
            this.translate(error);
        }
    }

    private parseDeviceId(deviceIdValue: unknown): string {
        try {
            return parseDeviceId(deviceIdValue);
        } catch (error: unknown) {
            if (error instanceof ValidationError) {
                throw new BadRequestException(error.message);
            }
            throw error;
        }
    }

    private parse(desiredValue: unknown): ReturnType<typeof parseDesiredState> {
        try {
            return parseDesiredState(desiredValue);
        } catch (error: unknown) {
            if (error instanceof ValidationError) {
                throw new BadRequestException(error.message);
            }
            throw error;
        }
    }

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

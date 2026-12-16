import {BadRequestException, Inject, Injectable, NotFoundException,} from "@nestjs/common";

import {parseOnboardDeviceId, type OnboardRow,} from "../lib/onboard";
import {ValidationError} from "../lib/validate";
import {ONBOARD_STORE, OnboardStore,} from "./onboard-store";

@Injectable()
export class OnboardService {
    public constructor(
        @Inject(ONBOARD_STORE) private readonly store: OnboardStore,
    ) {
    }

    /**
     * ownerSub is the Cognito sub of the owner: the controller resolves
     * it from the owner email before inserting, so the provisioning hook
     * can copy it into device_ownership.
     */
    public async create(
        deviceIdValue: unknown,
        ownerSub: string | null,
    ): Promise<OnboardRow> {
        return this.store.insert(this.parse(deviceIdValue), ownerSub);
    }

    public async list(): Promise<{ items: OnboardRow[] }> {
        return {items: await this.store.list()};
    }

    public async remove(deviceIdValue: unknown): Promise<void> {
        const deviceId = this.parse(deviceIdValue);
        const removed = await this.store.remove(deviceId);
        if (!removed) {
            throw new NotFoundException(
                `No device "${deviceId}" on the onboard list.`,
            );
        }
    }

    private parse(deviceIdValue: unknown): string {
        try {
            return parseOnboardDeviceId(deviceIdValue);
        } catch (error: unknown) {
            if (error instanceof ValidationError) {
                throw new BadRequestException(error.message);
            }
            throw error;
        }
    }
}

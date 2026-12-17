import {
    BadRequestException,
    ForbiddenException,
    Inject,
    Injectable,
    NotFoundException,
} from "@nestjs/common";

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

    /**
     * Self-service redemption: a user can reserve a pending row for
     * themselves and take over a claimed row that has no owner. Repeated
     * calls by the same user are idempotent and rewrite device_ownership, so
     * a missing or stale ownership row is compacted back.
     */
    public async claimForUser(
        deviceIdValue: unknown,
        userSub: string,
    ): Promise<OnboardRow> {
        const deviceId = this.parse(deviceIdValue);
        const row = await this.store.claim(deviceId, userSub);
        if (row === undefined) {
            throw new NotFoundException("Device not in the onboard list.");
        }
        if (row.status === "claimed") {
            if (row.owner === userSub) {
                await this.store.linkOwnership(deviceId, userSub);
                return row;
            }
            throw new ForbiddenException("The device is already activated.");
        }
        if (row.owner === userSub) {
            return row;
        }
        throw new ForbiddenException(
            "The device is already reserved by another user.",
        );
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

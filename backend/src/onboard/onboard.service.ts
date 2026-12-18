import {
    ConflictException,
    ForbiddenException,
    Inject,
    Injectable,
    NotFoundException,
    ServiceUnavailableException,
} from "@nestjs/common";

import {validateRequest} from "../lib/http-validation";
import {parseOnboardDeviceId, type OnboardRow,} from "../lib/onboard";
import {
    OnboardConflictError,
    OnboardStoreError,
    ONBOARD_STORE,
    type OnboardStore,
} from "./onboard-store";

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
        const deviceId = validateRequest(() => parseOnboardDeviceId(deviceIdValue));
        return this.call(() => this.store.insert(deviceId, ownerSub));
    }

    public async list(): Promise<OnboardRow[]> {
        return this.call(() => this.store.list());
    }

    public async remove(deviceIdValue: unknown): Promise<void> {
        const deviceId = validateRequest(() => parseOnboardDeviceId(deviceIdValue));
        const removed = await this.call(() => this.store.remove(deviceId));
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
        const deviceId = validateRequest(() => parseOnboardDeviceId(deviceIdValue));
        const row = await this.call(() => this.store.claim(deviceId, userSub));
        if (row === undefined) {
            throw new NotFoundException("Device not in the onboard list.");
        }
        if (row.status === "claimed") {
            if (row.owner === userSub) {
                await this.call(() => this.store.linkOwnership(deviceId, userSub));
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

    private async call<Value>(operation: () => Promise<Value>): Promise<Value> {
        try {
            return await operation();
        } catch (error: unknown) {
            return this.translate(error);
        }
    }

    /** Single translation point from the onboard store errors to HTTP. */
    private translate(error: unknown): never {
        if (error instanceof OnboardConflictError) {
            throw new ConflictException(error.message);
        }
        if (error instanceof OnboardStoreError) {
            throw new ServiceUnavailableException(error.message);
        }
        throw error;
    }
}

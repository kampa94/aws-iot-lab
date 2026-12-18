import {
    BadRequestException,
    UnprocessableEntityException,
} from "@nestjs/common";

import {LimitExceededError, ValidationError,} from "./validate";

/**
 * Runs validation and translates it to the HTTP contract: a
 * ValidationError is a 400, a LimitExceededError is a 422.
 */
export function validateRequest<Value>(validation: () => Value): Value {
    try {
        return validation();
    } catch (error: unknown) {
        if (error instanceof LimitExceededError) {
            throw new UnprocessableEntityException(error.message);
        }
        if (error instanceof ValidationError) {
            throw new BadRequestException(error.message);
        }
        throw error;
    }
}

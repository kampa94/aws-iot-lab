import type {ApiError} from "../api";

export type LoadState<T> =
    | {readonly kind: "idle"}
    | {readonly kind: "loading"}
    | {readonly kind: "ready"; readonly data: T}
    | {readonly kind: "error"; readonly error: ApiError};

export function idle<T>(): LoadState<T> {
    return {kind: "idle"};
}

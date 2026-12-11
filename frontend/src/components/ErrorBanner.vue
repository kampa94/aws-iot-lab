<script setup lang="ts">
import {NETWORK_ERROR_MESSAGE, REQUEST_TIMEOUT_MESSAGE, type ApiError} from "../api";

const props = defineProps<{
    error: ApiError;
    retryLabel?: string;
}>();

const emit = defineEmits<{retry: []}>();

function titleFor(error: ApiError): string {
    if (error.status === 0) {
        return error.message === REQUEST_TIMEOUT_MESSAGE ? "Tempo scaduto" : "Backend non raggiungibile";
    }
    return `Errore HTTP ${error.status}`;
}

function messageFor(error: ApiError): string {
    if (error.status === 0) {
        return error.message === REQUEST_TIMEOUT_MESSAGE ? REQUEST_TIMEOUT_MESSAGE : NETWORK_ERROR_MESSAGE;
    }
    return error.message;
}
</script>

<template>
    <div class="error-banner" role="alert">
        <strong>{{ titleFor(props.error) }}</strong>
        <span>{{ messageFor(props.error) }}</span>
        <button
            v-if="props.retryLabel !== undefined"
            type="button"
            class="secondary-button error-retry"
            @click="emit('retry')"
        >
            {{ props.retryLabel }}
        </button>
    </div>
</template>

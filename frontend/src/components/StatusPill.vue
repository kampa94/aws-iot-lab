<script setup lang="ts">
defineProps<{
    state: "loading" | "ok" | "error";
    label: string;
    title?: string | undefined;
}>();
</script>

<template>
    <span
        class="status-pill"
        :class="{
            'status-pill--loading': state === 'loading',
            'status-pill--ok': state === 'ok',
            'status-pill--error': state === 'error',
        }"
        role="status"
        :title="title"
    >
        {{ label }}
    </span>
</template>

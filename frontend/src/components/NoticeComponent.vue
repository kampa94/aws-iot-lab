<script setup lang="ts">
withDefaults(
    defineProps<{
        notice: string | null;
        alert: boolean;
        atomic?: boolean;
    }>(),
    {atomic: false},
);
</script>

<template>
    <div v-if="notice !== null" aria-live="polite" :aria-atomic="atomic ? 'true' : undefined">
        <p class="empty-state" :role="alert ? 'alert' : undefined">{{ notice }}</p>
    </div>
</template>

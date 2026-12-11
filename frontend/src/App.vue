<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref} from "vue";
import {RouterLink, RouterView} from "vue-router";

import StatusPill from "./components/StatusPill.vue";
import {getHealth} from "./api";
import {useAdminKey} from "./composables/useAdminKey";
import {useDevice} from "./composables/useDevice";
import {useTheme} from "./composables/useTheme";

const {theme, toggle} = useTheme();
const {hasKey} = useAdminKey();
const {deviceId} = useDevice();

const NAV_ITEMS = [
    {to: "/", label: "Dispositivo"},
    {to: "/comandi", label: "Comandi"},
    {to: "/statistiche", label: "Statistiche"},
    {to: "/admin", label: "Admin"},
] as const;

const HEALTH_POLL_MS = 30_000;

const healthState = ref<"loading" | "ok" | "error">("loading");
const healthLabel = ref("Verifica servizio…");
const healthTitle = ref<string | undefined>(undefined);
let healthTimer: ReturnType<typeof setInterval> | undefined;

const adminLabel = computed(() =>
    hasKey.value ? "Sessione admin attiva" : "Nessuna chiave admin",
);

async function pollHealth(): Promise<void> {
    healthState.value = "loading";
    healthLabel.value = "Verifica servizio…";
    const result = await getHealth();
    if (result.ok) {
        healthState.value = "ok";
        healthLabel.value = "Servizio OK";
        healthTitle.value = undefined;
    } else {
        healthState.value = "error";
        healthLabel.value =
            result.error.status === 0 ? "Servizio non raggiungibile" : "Servizio non disponibile";
        healthTitle.value =
            result.error.status === 0
                ? result.error.message
                : `HTTP ${result.error.status}: ${result.error.message}`;
    }
}

const sidebarOpen = ref(false);

function toggleSidebar(): void {
    sidebarOpen.value = !sidebarOpen.value;
}

function closeSidebar(): void {
    sidebarOpen.value = false;
}

onMounted(() => {
    void pollHealth();
    healthTimer = setInterval(() => {
        void pollHealth();
    }, HEALTH_POLL_MS);
});

onBeforeUnmount(() => {
    if (healthTimer !== undefined) {
        clearInterval(healthTimer);
    }
});
</script>

<template>
    <div class="shell" :class="{'shell--sidebar-open': sidebarOpen}">
        <a class="skip-link" href="#main-content">Salta al contenuto</a>

        <aside class="sidebar" aria-label="Navigazione principale">
            <div class="sidebar-brand">
                <p class="eyebrow">nExpressed</p>
                <p class="sidebar-brand-name">Console</p>
            </div>
            <nav class="sidebar-nav">
                <RouterLink
                    v-for="item in NAV_ITEMS"
                    :key="item.to"
                    :to="item.to"
                    class="sidebar-link"
                    @click="closeSidebar"
                >
                    {{ item.label }}
                    <span
                        v-if="item.to === '/admin' && hasKey"
                        class="sidebar-key-dot"
                        aria-hidden="true"
                    ></span>
                </RouterLink>
            </nav>
            <p class="sidebar-foot">
                {{ deviceId.trim().length === 0 ? "Nessun device selezionato" : deviceId }}
            </p>
        </aside>

        <header class="topbar">
            <button
                type="button"
                class="secondary-button hamburger"
                :aria-expanded="sidebarOpen"
                aria-controls="sidebar"
                aria-label="Apri o chiudi la navigazione"
                @click="toggleSidebar"
            >
                ☰
            </button>
            <p class="topbar-title">Macchine caffè connesse</p>
            <div class="topbar-status">
                <span class="topbar-admin" :title="adminLabel">{{ adminLabel }}</span>
                <StatusPill
                    :state="healthState"
                    :label="healthLabel"
                    :title="healthTitle"
                />
                <button
                    type="button"
                    class="secondary-button theme-toggle"
                    :aria-label="theme === 'dark' ? 'Passa al tema chiaro' : 'Passa al tema scuro'"
                    :aria-pressed="theme === 'dark'"
                    @click="toggle"
                >
                    {{ theme === "dark" ? "☾" : "☀" }}
                </button>
            </div>
        </header>

        <main id="main-content" class="content">
            <RouterView />
        </main>

        <div
            v-if="sidebarOpen"
            class="sidebar-backdrop"
            aria-hidden="true"
            @click="closeSidebar"
        ></div>
    </div>
</template>

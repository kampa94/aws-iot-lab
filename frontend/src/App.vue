<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref} from "vue";
import {RouterLink, RouterView, useRouter} from "vue-router";

import StatusPill from "./components/StatusPill.vue";
import {getHealth} from "./api";
import {COGNITO_GROUPS} from "./constants";
import {useDevice} from "./composables/useDevice";
import {useSession} from "./composables/useSession";
import {useTheme} from "./composables/useTheme";

const router = useRouter();
const {theme, toggle} = useTheme();
const {session, clearSession} = useSession();
const {deviceId} = useDevice();

const NAV_ITEMS = [
    {to: "/", label: "Dispositivo"},
    {to: "/comandi", label: "Comandi"},
    {to: "/statistiche", label: "Statistiche"},
    {to: "/admin", label: "Admin"},
] as const;

const isAdmin = computed(() => {
    const current = session.value;
    return current !== null && current.user.groups.includes(COGNITO_GROUPS.admins);
});
const navItems = computed(() =>
    NAV_ITEMS.filter((item) => item.to !== "/admin" || isAdmin.value),
);

const HEALTH_POLL_MS = 30_000;

const healthState = ref<"loading" | "ok" | "error">("loading");
const healthLabel = ref("Verifica servizio…");
const healthTitle = ref<string | undefined>(undefined);
let healthTimer: ReturnType<typeof setInterval> | undefined;

const sessionLabel = computed(() => {
    const current = session.value;
    if (current === null) {
        return null;
    }
    const groups = current.user.groups.join(", ");
    return groups.length === 0 ? current.user.email : `${current.user.email} — ${groups}`;
});

function logout(): void {
    clearSession();
    void router.push("/login");
}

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

function stopHealthPolling(): void {
    if (healthTimer !== undefined) {
        clearInterval(healthTimer);
        healthTimer = undefined;
    }
}

function startHealthPolling(): void {
    stopHealthPolling();
    if (document.hidden) {
        return;
    }
    void pollHealth();
    healthTimer = setInterval(() => {
        void pollHealth();
    }, HEALTH_POLL_MS);
}

function handleVisibilityChange(): void {
    if (document.hidden) {
        stopHealthPolling();
    } else {
        startHealthPolling();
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
    document.addEventListener("visibilitychange", handleVisibilityChange);
    startHealthPolling();
});

onBeforeUnmount(() => {
    stopHealthPolling();
    document.removeEventListener("visibilitychange", handleVisibilityChange);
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
                    v-for="item in navItems"
                    :key="item.to"
                    :to="item.to"
                    class="sidebar-link"
                    @click="closeSidebar"
                >
                    {{ item.label }}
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
                <template v-if="sessionLabel !== null">
                    <span class="topbar-admin">{{ sessionLabel }}</span>
                    <button type="button" class="secondary-button" @click="logout">Esci</button>
                </template>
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

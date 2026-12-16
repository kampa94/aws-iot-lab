<script setup lang="ts">
import {computed, onMounted, ref} from "vue";
import {useRouter} from "vue-router";

import ErrorBanner from "../components/ErrorBanner.vue";
import {
    addOnboardDevice,
    deleteOnboardDevice,
    getOnboardList,
    isValidDeviceId,
    type ApiError,
    type OnboardRow,
} from "../api";
import {formatTimestamp} from "../formatting";
import {useDevice} from "../composables/useDevice";
import {useSession} from "../composables/useSession";

const {user} = useSession();
const {select} = useDevice();
const router = useRouter();

/** Onboard management is restricted to the admins group. */
const isAdmin = computed(() => {
    const current = user.value;
    return current !== null && current.groups.includes("admins");
});

type ListState =
    | {readonly kind: "idle"}
    | {readonly kind: "loading"}
    | {readonly kind: "ready"; readonly rows: readonly OnboardRow[]}
    | {readonly kind: "error"; readonly error: ApiError};

const listState = ref<ListState>({kind: "idle"});
const loading = ref(false);
const adding = ref(false);
const deleting = ref(false);
const notice = ref<string | null>(null);
const noticeAlert = ref(false);
const newDeviceId = ref("");

function busy(): boolean {
    return loading.value || adding.value || deleting.value;
}

function showNotice(message: string, alert: boolean): void {
    notice.value = message;
    noticeAlert.value = alert;
}

async function loadList(successNotice?: string): Promise<void> {
    if (busy()) {
        return;
    }
    notice.value = null;
    loading.value = true;
    listState.value = {kind: "loading"};
    const result = await getOnboardList();
    listState.value = result.ok
        ? {kind: "ready", rows: result.data.items}
        : {kind: "error", error: result.error};
    loading.value = false;
    if (successNotice !== undefined && result.ok) {
        showNotice(successNotice, true);
    }
}

async function addDevice(): Promise<void> {
    if (busy()) {
        return;
    }
    const deviceId = newDeviceId.value.trim();
    if (!isValidDeviceId(deviceId)) {
        showNotice(
            "Formato deviceId non valido: 1-128 caratteri tra lettere, cifre, ':', '_' e '-'.",
            true,
        );
        return;
    }

    notice.value = null;
    adding.value = true;
    const result = await addOnboardDevice(deviceId);
    adding.value = false;
    if (!result.ok) {
        listState.value = {kind: "error", error: result.error};
        return;
    }
    newDeviceId.value = "";
    await loadList(`Device ${deviceId} aggiunto.`);
}

async function removeDevice(deviceId: string): Promise<void> {
    if (busy()) {
        return;
    }
    if (!window.confirm(`Rimuovere ${deviceId} dalla onboard list?`)) {
        return;
    }

    notice.value = null;
    deleting.value = true;
    const result = await deleteOnboardDevice(deviceId);
    deleting.value = false;
    if (!result.ok && result.error.status !== 404) {
        listState.value = {kind: "error", error: result.error};
        return;
    }
    await loadList(`Device ${deviceId} rimosso dalla onboard list.`);
}

function useForTelemetry(deviceId: string): void {
    select(deviceId);
    void router.push("/");
}

onMounted(() => {
    if (isAdmin.value) {
        void loadList();
    }
});
</script>

<template>
    <div class="view">
        <section v-if="!isAdmin" class="card" aria-labelledby="admin-title">
            <div class="section-heading">
                <div>
                    <h2 id="admin-title">Onboard list</h2>
                    <p class="section-note">Area riservata agli amministratori.</p>
                </div>
            </div>
            <p class="empty-state">
                Questo account non appartiene al gruppo admins: la gestione della onboard list non è disponibile.
            </p>
        </section>

        <section v-else class="card" aria-labelledby="admin-title">
            <div class="section-heading">
                <div>
                    <h2 id="admin-title">Onboard list</h2>
                    <p class="section-note">Dispositivi ammessi al provisioning.</p>
                    <p class="section-note">Le azioni modificano la tabella onboard del backend.</p>
                </div>
            </div>

            <form class="controls onboard-controls" novalidate @submit.prevent="addDevice">
                <label class="field field--device" for="onboard-device-id">
                    <span>Device ID da aggiungere</span>
                    <input
                        id="onboard-device-id"
                        v-model.trim="newDeviceId"
                        autocomplete="off"
                        spellcheck="false"
                        placeholder="nesxpressed-device-0002"
                        aria-describedby="onboard-device-hint"
                    />
                    <span id="onboard-device-hint" class="field-hint">1–128 caratteri: lettere, cifre, : _ -</span>
                </label>
                <button type="submit" :aria-disabled="busy()">{{ adding ? "Aggiunta…" : "Aggiungi" }}</button>
            </form>

            <div v-if="notice !== null" aria-live="polite">
                <p class="empty-state" :role="noticeAlert ? 'alert' : undefined">{{ notice }}</p>
            </div>

            <div aria-live="polite" aria-atomic="true">
                <p v-if="listState.kind === 'idle'" class="empty-state">
                    La lista si carica all'apertura della pagina.
                </p>
                <p v-else-if="listState.kind === 'loading'" class="empty-state">Caricamento…</p>
                <ErrorBanner
                    v-else-if="listState.kind === 'error'"
                    :error="listState.error"
                    retry-label="Riprova"
                    @retry="loadList()"
                />
                <p v-else-if="listState.rows.length === 0" class="empty-state">
                    Lista onboard vuota: aggiungere un device.
                </p>
                <div v-else class="table-wrapper" tabindex="0" role="region" aria-label="Tabella onboard, scorrevole orizzontalmente">
                    <table class="data-table">
                        <caption class="sr-only">Dispositivi in lista di onboarding</caption>
                        <thead>
                            <tr>
                                <th>deviceId</th>
                                <th>status</th>
                                <th>createdAt</th>
                                <th>claimedAt</th>
                                <th><span class="sr-only">Azioni</span></th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr v-for="row in listState.rows" :key="row.deviceId">
                                <td class="onboard-device">
                                    <span>{{ row.deviceId }}</span>
                                    <button
                                        type="button"
                                        class="secondary-button row-action"
                                        @click="useForTelemetry(row.deviceId)"
                                    >
                                        Usa per telemetria
                                    </button>
                                </td>
                                <td>
                                    <span class="status-badge" :class="row.status">{{ row.status }}</span>
                                </td>
                                <td>{{ formatTimestamp(row.createdAt) }}</td>
                                <td>{{ row.claimedAt === null ? "—" : formatTimestamp(row.claimedAt) }}</td>
                                <td>
                                    <button
                                        type="button"
                                        class="secondary-button danger-button"
                                        :aria-label="`Elimina ${row.deviceId}`"
                                        @click="removeDevice(row.deviceId)"
                                    >
                                        Elimina
                                    </button>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>
        </section>
    </div>
</template>

<script setup lang="ts">
import {computed, ref} from "vue";

import ErrorBanner from "../components/ErrorBanner.vue";
import {
    getShadow,
    setDesiredState,
    type ApiError,
    type DesiredInput,
    type ShadowView,
} from "../api";
import {formatNumber, formatTimestamp} from "../formatting";
import {useAdminKey} from "../composables/useAdminKey";
import {useDevice} from "../composables/useDevice";

const {deviceId} = useDevice();
const {adminKey, hasKey} = useAdminKey();

type LoadState =
    | {readonly kind: "idle"}
    | {readonly kind: "loading"}
    | {readonly kind: "ready"; readonly view: ShadowView}
    | {readonly kind: "error"; readonly error: ApiError};

const shadowState = ref<LoadState>({kind: "idle"});
const loading = ref(false);
const applying = ref(false);
const notice = ref<string | null>(null);
const noticeAlert = ref(false);

const power = ref("");
const waterInput = ref("");
const coffeeInput = ref("");
const brew = ref(false);

const DESIRED_LABELS: Readonly<Record<string, string>> = {
    power: "Accensione",
    waterMl: "Acqua target (ml)",
    coffeeG: "Caffè target (g)",
    brew: "Espresso",
};

const REPORTED_LABELS: Readonly<Record<string, string>> = {
    state: "Stato",
    waterMl: "Acqua (ml)",
    coffeeG: "Caffè (g)",
    temperatureC: "Temperatura (°C)",
    espressosBrewed: "Espressi",
    updatedAt: "Aggiornato",
};

const adminNotice = computed(() =>
    hasKey.value ? null : "Inserire la chiave admin nella vista Admin.",
);

function showNotice(message: string, alert: boolean): void {
    notice.value = message;
    noticeAlert.value = alert;
}

function rowsFor(
    labels: Readonly<Record<string, string>>,
    state: Readonly<Record<string, unknown>> | null,
): {label: string; value: string; numeric: boolean}[] {
    if (state === null) {
        return [];
    }
    const rows: {label: string; value: string; numeric: boolean}[] = [];
    for (const [key, label] of Object.entries(labels)) {
        if (!Object.hasOwn(state, key)) {
            continue;
        }
        const value = state[key];
        let text: string;
        let numeric = false;
        if (key === "brew") {
            text = value === true ? "richiesto" : String(value);
        } else if (key === "updatedAt") {
            text = typeof value === "string" ? formatTimestamp(value) : String(value);
        } else if (typeof value === "number") {
            text = formatNumber(value);
            numeric = true;
        } else {
            text = String(value);
        }
        rows.push({label, value: text, numeric});
    }
    return rows;
}

const desiredRows = computed(() =>
    shadowState.value.kind === "ready"
        ? rowsFor(DESIRED_LABELS, shadowState.value.view.desired)
        : [],
);
const reportedRows = computed(() =>
    shadowState.value.kind === "ready"
        ? rowsFor(REPORTED_LABELS, shadowState.value.view.reported)
        : [],
);
const shadowVersion = computed(() =>
    shadowState.value.kind === "ready"
        ? shadowVersionText(shadowState.value.view)
        : "Versione shadow non disponibile.",
);

function shadowVersionText(view: ShadowView): string {
    return view.version === null
        ? "Versione shadow non disponibile."
        : `Versione shadow: ${formatNumber(view.version, 0)}`;
}

async function loadShadow(): Promise<void> {
    if (loading.value || applying.value) {
        return;
    }
    const device = deviceId.value.trim();
    if (device.length === 0) {
        showNotice("Inserire un device ID nella vista Dispositivo.", true);
        return;
    }
    if (!hasKey.value) {
        showNotice("Inserire la chiave admin nella vista Admin.", true);
        return;
    }

    notice.value = null;
    loading.value = true;
    shadowState.value = {kind: "loading"};
    const result = await getShadow(adminKey.value.trim(), device);
    shadowState.value = result.ok
        ? {kind: "ready", view: result.data}
        : {kind: "error", error: result.error};
    loading.value = false;
}

type DesiredResolution =
    | {readonly ok: true; readonly desired: DesiredInput}
    | {readonly ok: false; readonly message: string};

function resolveDesired(): DesiredResolution {
    const powerValue = power.value === "on" || power.value === "off" ? power.value : undefined;
    const water =
        waterInput.value.trim().length === 0 ? undefined : Number(waterInput.value.trim());
    if (water !== undefined && (!Number.isSafeInteger(water) || water < 0)) {
        return {
            ok: false,
            message: 'Il campo "Acqua target (ml)" deve essere un intero maggiore o uguale a 0.',
        };
    }
    const coffee =
        coffeeInput.value.trim().length === 0 ? undefined : Number(coffeeInput.value.trim());
    if (coffee !== undefined && (!Number.isSafeInteger(coffee) || coffee < 0)) {
        return {
            ok: false,
            message: 'Il campo "Caffè target (g)" deve essere un intero maggiore o uguale a 0.',
        };
    }
    const brewWanted = brew.value;

    if (
        powerValue === undefined
        && water === undefined
        && coffee === undefined
        && !brewWanted
    ) {
        return {ok: false, message: "Compilare almeno un campo del desired state."};
    }
    return {
        ok: true,
        desired: {
            ...(powerValue === undefined ? {} : {power: powerValue}),
            ...(water === undefined ? {} : {waterMl: water}),
            ...(coffee === undefined ? {} : {coffeeG: coffee}),
            ...(brewWanted ? {brew: true as const} : {}),
        },
    };
}

async function applyDesired(): Promise<void> {
    if (loading.value || applying.value) {
        return;
    }
    const device = deviceId.value.trim();
    if (device.length === 0) {
        showNotice("Inserire un device ID nella vista Dispositivo.", true);
        return;
    }
    if (!hasKey.value) {
        showNotice("Inserire la chiave admin nella vista Admin.", true);
        return;
    }
    const resolution = resolveDesired();
    if (!resolution.ok) {
        showNotice(resolution.message, true);
        return;
    }

    notice.value = null;
    applying.value = true;
    const result = await setDesiredState(adminKey.value.trim(), device, resolution.desired);
    applying.value = false;
    if (!result.ok) {
        shadowState.value = {kind: "error", error: result.error};
        return;
    }
    await loadShadow();
    showNotice("Desired inviato alla macchina.", true);
    power.value = "";
    waterInput.value = "";
    coffeeInput.value = "";
    brew.value = false;
}
</script>

<template>
    <div class="view">
        <section class="card" aria-labelledby="commands-title">
            <div class="section-heading">
                <div>
                    <h2 id="commands-title">Comandi macchina</h2>
                    <p class="section-note">Digital twin: desired state per il device selezionato.</p>
                    <p class="section-note">La chiave admin si imposta nella vista Admin.</p>
                </div>
            </div>

            <p v-if="adminNotice !== null" class="section-note" role="status">{{ adminNotice }}</p>

            <div class="controls onboard-controls">
                <label class="field field--device" for="command-device">
                    <span>Device ID</span>
                    <input
                        id="command-device"
                        v-model.trim="deviceId"
                        placeholder="es. nesxpressed-device-0001"
                        spellcheck="false"
                        autocomplete="off"
                    />
                </label>
                <button type="button" class="secondary-button" :aria-disabled="loading || applying" @click="loadShadow">
                    {{ loading ? "Caricamento…" : "Carica shadow" }}
                </button>
            </div>

            <form class="controls onboard-controls" novalidate @submit.prevent="applyDesired">
                <label class="field" for="shadow-power">
                    <span>Accensione</span>
                    <select id="shadow-power" v-model="power">
                        <option value="">— invariato</option>
                        <option value="on">on</option>
                        <option value="off">off</option>
                    </select>
                </label>
                <label class="field" for="shadow-water">
                    <span>Acqua target (ml)</span>
                    <input id="shadow-water" v-model="waterInput" type="number" min="0" step="1" placeholder="es. 900" inputmode="numeric" />
                </label>
                <label class="field" for="shadow-coffee">
                    <span>Caffè target (g)</span>
                    <input id="shadow-coffee" v-model="coffeeInput" type="number" min="0" step="1" placeholder="es. 200" inputmode="numeric" />
                </label>
                <label class="field field--check" for="shadow-brew">
                    <input id="shadow-brew" v-model="brew" type="checkbox" />
                    <span>Espresso (one-shot)</span>
                </label>
                <button type="submit" :aria-disabled="loading || applying">
                    {{ applying ? "Invio…" : "Invia desired" }}
                </button>
            </form>

            <div v-if="notice !== null" aria-live="polite">
                <p class="empty-state" :role="noticeAlert ? 'alert' : undefined">{{ notice }}</p>
            </div>

            <div aria-live="polite" aria-atomic="true">
                <p v-if="shadowState.kind === 'idle'" class="empty-state">
                    Selezionare il device e premere Carica shadow.
                </p>
                <p v-else-if="shadowState.kind === 'loading'" class="empty-state">Caricamento…</p>
                <ErrorBanner
                    v-else-if="shadowState.kind === 'error'"
                    :error="shadowState.error"
                    retry-label="Riprova"
                    @retry="loadShadow"
                />
                <div v-else class="shadow-state">
                    <p class="section-note">{{ shadowVersion }}</p>
                    <p class="section-note">Desired (obiettivo cloud)</p>
                    <p v-if="desiredRows.length === 0" class="empty-state">Nessuno stato desired.</p>
                    <dl v-else class="latest-grid">
                        <div v-for="row in desiredRows" :key="row.label" class="latest-item">
                            <dt>{{ row.label }}</dt>
                            <dd :class="{'numeric-value': row.numeric}">{{ row.value }}</dd>
                        </div>
                    </dl>
                    <p class="section-note">Reported (stato macchina)</p>
                    <p v-if="reportedRows.length === 0" class="empty-state">
                        La macchina non ha ancora riportato lo stato.
                    </p>
                    <dl v-else class="latest-grid">
                        <div v-for="row in reportedRows" :key="row.label" class="latest-item">
                            <dt>{{ row.label }}</dt>
                            <dd :class="{'numeric-value': row.numeric}">{{ row.value }}</dd>
                        </div>
                    </dl>
                </div>
            </div>
        </section>
    </div>
</template>

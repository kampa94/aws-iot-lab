<script setup lang="ts">
import {computed, onMounted, ref} from "vue";

import ErrorBanner from "../components/ErrorBanner.vue";
import NoticeComponent from "../components/NoticeComponent.vue";
import {
    getArchiveAggregate,
    getDevices,
    getMaintenance,
    type AggregateMetric,
    type ApiError,
    type DeviceSummary,
    type MaintenanceStatus,
    type TelemetryBucket,
} from "../api";
import {bucketBars} from "../charts";
import {
    dateTimeLocalToIso,
    formatNumber,
    formatTimestamp,
    toDateTimeLocalValue,
} from "../formatting";
import {useDevice} from "../composables/useDevice";
import {idle, type LoadState} from "../composables/useLoadState";
import {useNotice} from "../composables/useNotice";

const {deviceId, select} = useDevice();
const {notice, noticeAlert, showNotice} = useNotice();

const deviceListState = ref<LoadState<readonly DeviceSummary[]>>(idle());
const maintenanceState = ref<LoadState<MaintenanceStatus>>(idle());
const archiveState = ref<LoadState<readonly TelemetryBucket[]>>(idle());
const loading = ref(false);

const now = new Date();
const fromInput = ref(toDateTimeLocalValue(new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)));
const toInput = ref(toDateTimeLocalValue(now));
const bucketPreset = ref("3600");
const bucketInput = ref("3600");
const metric = ref<AggregateMetric>("espressosBrewed");

const METRIC_LABELS: Readonly<Record<AggregateMetric, string>> = {
    temperatureC: "Temperatura (°C)",
    waterMl: "Acqua (ml)",
    coffeeG: "Caffè (g)",
    espressosBrewed: "Espressi",
};

const WARNING_LABELS: Readonly<Record<string, string>> = {
    descale_due: "Decalcificazione consigliata",
    boiler_service_due: "Manutenzione caldaia consigliata",
};

const showBucketInput = computed(() => bucketPreset.value === "custom");
const bucketSeconds = computed(() => {
    const value = Number(showBucketInput.value ? bucketInput.value : bucketPreset.value);
    return Number.isSafeInteger(value) && value >= 1 ? value : null;
});

async function loadDevices(): Promise<void> {
    if (deviceListState.value.kind === "loading") {
        return;
    }
    deviceListState.value = {kind: "loading"};
    const result = await getDevices();
    deviceListState.value = result.ok
        ? {kind: "ready", data: result.data.items}
        : {kind: "error", error: result.error};
}

const devices = computed(() =>
    deviceListState.value.kind === "ready" ? deviceListState.value.data : [],
);

const showDeviceSelect = computed(() =>
    deviceListState.value.kind === "ready" && deviceListState.value.data.length > 0,
);

const deviceHint = computed(() => {
    switch (deviceListState.value.kind) {
        case "loading":
            return "Caricamento dispositivi…";
        case "ready":
            return deviceListState.value.data.length === 0
                ? "Nessuna macchina assegnata al tuo account."
                : "Seleziona un dispositivo o inserisci il device ID a mano.";
        case "error":
            return "Lista dispositivi non disponibile: inserire il device ID a mano.";
        default:
            return "La lista dispositivi si carica all'apertura della pagina.";
    }
});

function deviceLabel(device: DeviceSummary): string {
    return device.thingTypeName === undefined || device.thingTypeName === null
        ? device.deviceId
        : `${device.deviceId} — ${device.thingTypeName}`;
}

function onDeviceSelect(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    if (value.length > 0) {
        select(value);
    }
}

function windowResolution(): {from: string; to: string} | {error: ApiError} {
    const from = dateTimeLocalToIso(fromInput.value);
    const to = dateTimeLocalToIso(toInput.value);
    if (from === null || to === null) {
        return {error: {status: 400, message: "Inserire una finestra temporale valida."}};
    }
    if (Date.parse(from) > Date.parse(to)) {
        return {
            error: {
                status: 400,
                message: "La data iniziale deve essere precedente o uguale a quella finale.",
            },
        };
    }
    return {from, to};
}

async function refresh(): Promise<void> {
    if (loading.value) {
        return;
    }
    const device = deviceId.value.trim();
    if (device.length === 0) {
        showNotice("Inserire un device ID nella vista Dispositivo.", true);
        return;
    }
    const timeWindow = windowResolution();
    if ("error" in timeWindow) {
        showNotice(timeWindow.error.message, true);
        return;
    }
    if (bucketSeconds.value === null) {
        showNotice("Il bucket deve essere un numero intero positivo.", true);
        return;
    }

    loading.value = true;
    maintenanceState.value = {kind: "loading"};
    archiveState.value = {kind: "loading"};

    const maintenance = getMaintenance(device).then((result) => {
        maintenanceState.value = result.ok
            ? {kind: "ready", data: result.data}
            : {kind: "error", error: result.error};
    });
    const archive = getArchiveAggregate(
        device,
        timeWindow.from,
        timeWindow.to,
        bucketSeconds.value,
    ).then((result) => {
        archiveState.value = result.ok
            ? {kind: "ready", data: result.data.buckets}
            : {kind: "error", error: result.error};
    });

    await Promise.allSettled([maintenance, archive]);
    loading.value = false;
}

function onPresetChange(): void {
    if (bucketPreset.value !== "custom") {
        bucketInput.value = bucketPreset.value;
    }
}

function formatHours(milliseconds: number): string {
    return `${formatNumber(milliseconds / 3_600_000)} h`;
}

const maintenanceRows = computed(() => {
    if (maintenanceState.value.kind !== "ready") {
        return [];
    }
    const counters = maintenanceState.value.data.counters;
    return [
        {label: "Espressi totali", value: formatNumber(counters.espressosBrewed, 0)},
        {label: "Ore caldaia", value: formatHours(counters.boilerOnMs)},
        {label: "Acqua erogata", value: `${formatNumber(counters.waterPumpedMlTotal / 1000)} l`},
        {label: "Espressi da decalcificazione", value: formatNumber(counters.brewsSinceDescale, 0)},
    ];
});

const maintenanceWarnings = computed(() => {
    if (maintenanceState.value.kind !== "ready") {
        return [];
    }
    return maintenanceState.value.data.warnings
        .map((warning) => WARNING_LABELS[warning] ?? warning);
});

const maintenanceAsOf = computed(() => {
    if (maintenanceState.value.kind !== "ready") {
        return null;
    }
    const asOf = maintenanceState.value.data.asOf;
    return asOf.length === 0 ? null : formatTimestamp(asOf);
});

const archiveChart = computed(() =>
    archiveState.value.kind === "ready"
        ? bucketBars(archiveState.value.data, metric.value)
        : null,
);

const archiveRows = computed(() => {
    if (archiveState.value.kind !== "ready") {
        return [];
    }
    return archiveState.value.data.map((bucket) => {
        const stats = bucket[metric.value];
        return {
            bucketStart: formatTimestamp(bucket.bucketStart),
            count: formatNumber(bucket.count, 0),
            avg: stats === undefined ? "--" : formatNumber(stats.avg),
            min: stats === undefined ? "--" : formatNumber(stats.min),
            max: stats === undefined ? "--" : formatNumber(stats.max),
        };
    });
});

onMounted(() => {
    void loadDevices();
    if (deviceId.value.trim().length > 0) {
        void refresh();
    }
});
</script>

<template>
    <div class="view">
        <section class="card" aria-labelledby="statistics-title">
            <div class="section-heading">
                <div>
                    <h2 id="statistics-title">Statistiche e manutenzione</h2>
                    <p class="section-note">
                        Dati di vita macchina: contatori, avvisi e storico oltre la finestra DynamoDB.
                    </p>
                </div>
            </div>

            <div class="controls query-controls">
                <div class="field field--device">
                    <label for="statistics-device">Device ID</label>
                    <select
                        v-if="showDeviceSelect"
                        id="statistics-select"
                        :value="deviceId"
                        aria-label="Dispositivi provisionati"
                        @change="onDeviceSelect"
                    >
                        <option value="">Seleziona un dispositivo…</option>
                        <option v-for="device in devices" :key="device.deviceId" :value="device.deviceId">
                            {{ deviceLabel(device) }}
                        </option>
                    </select>
                    <input
                        id="statistics-device"
                        v-model.trim="deviceId"
                        :placeholder="showDeviceSelect ? '…oppure inserisci un device ID' : 'es. nesxpressed-device-0001'"
                        required
                        spellcheck="false"
                        autocomplete="off"
                    />
                    <p class="field-hint" aria-live="polite">{{ deviceHint }}</p>
                    <button
                        v-if="deviceListState.kind === 'error'"
                        type="button"
                        class="secondary-button"
                        @click="loadDevices()"
                    >
                        Ricarica lista
                    </button>
                </div>
                <label class="field" for="statistics-from">
                    <span>Da</span>
                    <input id="statistics-from" v-model="fromInput" type="datetime-local" required />
                </label>
                <label class="field" for="statistics-to">
                    <span>A</span>
                    <input id="statistics-to" v-model="toInput" type="datetime-local" required />
                </label>
                <div class="field">
                    <label for="archive-bucket-preset">Bucket</label>
                    <div class="bucket-controls">
                        <select id="archive-bucket-preset" v-model="bucketPreset" @change="onPresetChange">
                            <option value="3600">1 ora</option>
                            <option value="86400">1 giorno</option>
                            <option value="custom">Personalizzato</option>
                        </select>
                        <input
                            v-if="showBucketInput"
                            id="archive-bucket"
                            v-model="bucketInput"
                            type="number"
                            min="1"
                            step="1"
                            aria-label="Bucket personalizzato in secondi"
                        />
                    </div>
                </div>
                <label class="field" for="archive-metric">
                    <span>Metrica</span>
                    <select id="archive-metric" v-model="metric">
                        <option v-for="(label, key) in METRIC_LABELS" :key="key" :value="key">
                            {{ label }}
                        </option>
                    </select>
                </label>
                <button type="button" :aria-disabled="loading" @click="refresh">
                    {{ loading ? "Aggiornamento…" : "Aggiorna dati" }}
                </button>
            </div>

            <NoticeComponent :notice="notice" :alert="noticeAlert" atomic />
        </section>

        <section class="card" aria-labelledby="maintenance-title">
            <div class="section-heading">
                <div>
                    <h2 id="maintenance-title">Manutenzione</h2>
                    <p class="section-note">
                        {{ maintenanceAsOf === null ? "" : `Rilevato alle ${maintenanceAsOf}. ` }}
                        La decalcificazione si esegue dalla vista Comandi.
                    </p>
                </div>
            </div>
            <div aria-live="polite" aria-atomic="true">
                <p v-if="maintenanceState.kind === 'idle'" class="empty-state">
                    Selezionare un device e premere Aggiorna dati.
                </p>
                <p v-else-if="maintenanceState.kind === 'loading'" class="empty-state">Caricamento…</p>
                <ErrorBanner
                    v-else-if="maintenanceState.kind === 'error' && maintenanceState.error.status !== 404"
                    :error="maintenanceState.error"
                    retry-label="Riprova"
                    @retry="refresh"
                />
                <p v-else-if="maintenanceState.kind === 'error'" class="empty-state">Nessun dato per il device</p>
                <template v-else>
                    <ul v-if="maintenanceWarnings.length > 0" class="notice-list">
                        <li v-for="warning in maintenanceWarnings" :key="warning">{{ warning }}</li>
                    </ul>
                    <p v-else class="empty-state">Nessun avviso di manutenzione attivo.</p>
                    <dl class="latest-grid">
                        <div v-for="row in maintenanceRows" :key="row.label" class="latest-item">
                            <dt>{{ row.label }}</dt>
                            <dd class="numeric-value">{{ row.value }}</dd>
                        </div>
                    </dl>
                </template>
            </div>
        </section>

        <section class="card" aria-labelledby="archive-title">
            <div class="section-heading">
                <div>
                    <h2 id="archive-title">Storico archivio</h2>
                    <p class="section-note">
                        Barra: media. Whiskers: minimo e massimo. Fonte: archivio S3 via Athena.
                    </p>
                </div>
            </div>
            <div aria-live="polite" aria-atomic="true">
                <p v-if="archiveState.kind === 'idle'" class="empty-state">
                    Selezionare un device e premere Aggiorna dati.
                </p>
                <p v-else-if="archiveState.kind === 'loading'" class="empty-state">Caricamento…</p>
                <ErrorBanner
                    v-else-if="archiveState.kind === 'error'"
                    :error="archiveState.error"
                    retry-label="Riprova"
                    @retry="refresh"
                />
                <p v-else-if="archiveState.data.length === 0" class="empty-state">
                    Nessun bucket nella finestra. Allargare l'intervallo e riprovare.
                </p>
                <template v-else>
                    <div
                        class="chart-container"
                        tabindex="0"
                        role="region"
                        aria-label="Grafico archivio, scorrevole orizzontalmente"
                        v-html="archiveChart"
                    ></div>
                    <div class="table-wrapper" tabindex="0" role="region" aria-label="Tabella archivio, scorrevole orizzontalmente">
                        <table class="data-table">
                            <caption class="sr-only">Bucket archivio per {{ METRIC_LABELS[metric] }}</caption>
                            <thead>
                                <tr>
                                    <th>Inizio bucket</th>
                                    <th class="numeric">Campioni</th>
                                    <th class="numeric">Media</th>
                                    <th class="numeric">Min</th>
                                    <th class="numeric">Max</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr v-for="row in archiveRows" :key="row.bucketStart">
                                    <td>{{ row.bucketStart }}</td>
                                    <td class="numeric">{{ row.count }}</td>
                                    <td class="numeric">{{ row.avg }}</td>
                                    <td class="numeric">{{ row.min }}</td>
                                    <td class="numeric">{{ row.max }}</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </template>
            </div>
        </section>
    </div>
</template>

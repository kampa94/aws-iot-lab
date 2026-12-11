<script setup lang="ts">
import {computed, onMounted, ref} from "vue";

import ErrorBanner from "../components/ErrorBanner.vue";
import {
    getAggregate,
    getLatest,
    getTelemetry,
    type AggregateMetric,
    type ApiError,
    type TelemetryBucket,
    type TelemetryItem,
} from "../api";
import {bucketBars} from "../charts";
import {
    dateTimeLocalToIso,
    formatNumber,
    formatTimestamp,
    toDateTimeLocalValue,
} from "../formatting";
import {useDevice} from "../composables/useDevice";

const {deviceId} = useDevice();

type LoadState<T> =
    | {readonly kind: "idle"}
    | {readonly kind: "loading"}
    | {readonly kind: "ready"; readonly data: T}
    | {readonly kind: "error"; readonly error: ApiError};

function idle<T>(): LoadState<T> {
    return {kind: "idle"};
}

const latestState = ref<LoadState<TelemetryItem>>(idle());
const telemetryState = ref<LoadState<readonly TelemetryItem[]>>(
    idle(),
);
const aggregateState = ref<LoadState<readonly TelemetryBucket[]>>(
    idle(),
);
const lastUpdated = ref<string | null>(null);

const now = new Date();
const fromInput = ref(toDateTimeLocalValue(new Date(now.getTime() - 24 * 60 * 60 * 1000)));
const toInput = ref(toDateTimeLocalValue(now));
const bucketPreset = ref("60");
const bucketInput = ref("60");
const metric = ref<AggregateMetric>("temperatureC");
const refreshing = ref(false);

const timeFormatter = new Intl.DateTimeFormat("it-IT", {
    hour: "2-digit",
    minute: "2-digit",
});

const METRIC_LABELS: Readonly<Record<AggregateMetric, string>> = {
    temperatureC: "Temperatura (°C)",
    waterMl: "Acqua (ml)",
    coffeeG: "Caffè (g)",
    espressosBrewed: "Espressi",
};

const showBucketInput = computed(() => bucketPreset.value === "custom");
const bucketSeconds = computed(() => {
    const value = Number(showBucketInput.value ? bucketInput.value : bucketPreset.value);
    return Number.isSafeInteger(value) && value >= 1 ? value : null;
});

const bucketHint = computed(() => {
    const from = dateTimeLocalToIso(fromInput.value);
    const to = dateTimeLocalToIso(toInput.value);
    if (from === null || to === null || bucketSeconds.value === null) {
        return {text: "Numero di bucket non disponibile.", warning: false};
    }
    const seconds = (Date.parse(to) - Date.parse(from)) / 1000;
    if (seconds < 0) {
        return {text: "Numero di bucket non disponibile.", warning: false};
    }
    const count = Math.ceil(seconds / bucketSeconds.value);
    let text = `≈ ${formatNumber(count, 0)} bucket`;
    let warning = false;
    if (count > 300) {
        text += ". finestra troppo fine per il bucket: allargare il bucket o restringere la finestra";
        warning = true;
    }
    return {text, warning};
});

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
    if (refreshing.value) {
        return;
    }
    const device = deviceId.value.trim();
    if (device.length === 0) {
        for (const slot of [latestState, telemetryState, aggregateState]) {
            slot.value = {kind: "idle"};
        }
        return;
    }
    const timeWindow = windowResolution();
    if ("error" in timeWindow) {
        for (const slot of [latestState, telemetryState, aggregateState]) {
            slot.value = {kind: "error", error: timeWindow.error};
        }
        return;
    }

    refreshing.value = true;
    latestState.value = {kind: "loading"};
    telemetryState.value = {kind: "loading"};
    aggregateState.value = {kind: "loading"};

    const latest = getLatest(device).then((result) => {
        latestState.value = result.ok
            ? {kind: "ready", data: result.data}
            : {kind: "error", error: result.error};
    });
    const telemetry = getTelemetry(device, timeWindow.from, timeWindow.to).then((result) => {
        telemetryState.value = result.ok
            ? {kind: "ready", data: result.data.items}
            : {kind: "error", error: result.error};
    });
    const aggregate =
        bucketSeconds.value === null
            ? Promise.resolve().then(() => {
                  aggregateState.value = {
                      kind: "error",
                      error: {
                          status: 400,
                          message: "Il bucket deve essere un numero intero positivo.",
                      },
                  };
              })
            : getAggregate(device, timeWindow.from, timeWindow.to, bucketSeconds.value).then((result) => {
                  aggregateState.value = result.ok
                      ? {kind: "ready", data: result.data.buckets}
                      : {kind: "error", error: result.error};
              });

    await Promise.allSettled([latest, telemetry, aggregate]);
    lastUpdated.value = `Aggiornato alle ${timeFormatter.format(new Date())}`;
    refreshing.value = false;
}

function onPresetChange(): void {
    if (bucketPreset.value !== "custom") {
        bucketInput.value = bucketPreset.value;
    }
}

const latestRows = computed(() => {
    if (latestState.value.kind !== "ready") {
        return [];
    }
    const item = latestState.value.data;
    const rows: {label: string; value: string; numeric?: boolean}[] = [
        {label: "Evento", value: item.event || "--"},
        {label: "Stato", value: item.state || "--"},
        {label: "Timestamp", value: formatTimestamp(item.timestamp)},
    ];
    const numeric = (label: string, value: number | undefined): void => {
        if (value !== undefined) {
            rows.push({label, value: formatNumber(value), numeric: true});
        }
    };
    numeric("Acqua (ml)", item.waterMl);
    numeric("Caffè (g)", item.coffeeG);
    numeric("Temperatura (°C)", item.temperatureC);
    numeric("Espressi", item.espressosBrewed);
    return rows;
});

const aggregateChart = computed(() =>
    aggregateState.value.kind === "ready"
        ? bucketBars(aggregateState.value.data, metric.value)
        : null,
);

const aggregateRows = computed(() => {
    if (aggregateState.value.kind !== "ready") {
        return [];
    }
    return aggregateState.value.data.map((bucket) => {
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
    void refresh();
});
</script>

<template>
    <form class="view" novalidate @submit.prevent="refresh">
        <section class="card query-panel" aria-label="Filtri telemetria">
            <div class="controls query-controls">
                <label class="field field--device" for="device-id">
                    <span>Device ID</span>
                    <input
                        id="device-id"
                        v-model.trim="deviceId"
                        placeholder="es. nesxpressed-device-0001"
                        required
                        spellcheck="false"
                        autocomplete="off"
                    />
                </label>
                <label class="field" for="from">
                    <span>Da</span>
                    <input id="from" v-model="fromInput" type="datetime-local" required />
                </label>
                <label class="field" for="to">
                    <span>A</span>
                    <input id="to" v-model="toInput" type="datetime-local" required />
                </label>
                <div class="field">
                    <label for="bucket-preset">Bucket</label>
                    <div class="bucket-controls">
                        <select id="bucket-preset" v-model="bucketPreset" @change="onPresetChange">
                            <option value="60">1 min</option>
                            <option value="300">5 min</option>
                            <option value="900">15 min</option>
                            <option value="custom">Personalizzato</option>
                        </select>
                        <input
                            v-if="showBucketInput"
                            id="bucket"
                            v-model="bucketInput"
                            type="number"
                            min="1"
                            step="1"
                            aria-label="Bucket personalizzato in secondi"
                        />
                    </div>
                    <p class="field-hint" :class="{'field-hint--warning': bucketHint.warning}" aria-live="polite">
                        {{ bucketHint.text }}
                    </p>
                </div>
                <label class="field" for="metric">
                    <span>Metrica</span>
                    <select id="metric" v-model="metric">
                        <option v-for="(label, key) in METRIC_LABELS" :key="key" :value="key">
                            {{ label }}
                        </option>
                    </select>
                </label>
                <button type="submit" :aria-disabled="refreshing">
                    {{ refreshing ? "Aggiornamento…" : "Aggiorna dati" }}
                </button>
            </div>
            <p class="section-note">
                {{ lastUpdated ?? "Mai aggiornato in questa sessione." }}
            </p>
        </section>

        <section class="card" aria-labelledby="latest-title">
            <div class="section-heading"><h2 id="latest-title">Ultimo stato</h2></div>
            <div aria-live="polite" aria-atomic="true">
                <p v-if="latestState.kind === 'idle'" class="empty-state">
                    {{ deviceId.trim().length === 0 ? "Inserire un device ID per vedere i dati." : "Premere Aggiorna dati." }}
                </p>
                <p v-else-if="latestState.kind === 'loading'" class="empty-state">Caricamento…</p>
                <ErrorBanner
                    v-else-if="latestState.kind === 'error' && latestState.error.status !== 404"
                    :error="latestState.error"
                    retry-label="Riprova"
                    @retry="refresh"
                />
                <p v-else-if="latestState.kind === 'error'" class="empty-state">Nessun dato per il device</p>
                <dl v-else class="latest-grid">
                    <div v-for="row in latestRows" :key="row.label" class="latest-item">
                        <dt>{{ row.label }}</dt>
                        <dd :class="{'numeric-value': row.numeric === true}">{{ row.value }}</dd>
                    </div>
                </dl>
            </div>
        </section>

        <section class="card" aria-labelledby="telemetry-title">
            <div class="section-heading">
                <div>
                    <h2 id="telemetry-title">Telemetria</h2>
                    <p class="section-note">Massimo 100 record, più recenti in cima.</p>
                </div>
            </div>
            <div aria-live="polite" aria-atomic="true">
                <p v-if="telemetryState.kind === 'idle'" class="empty-state">
                    {{ deviceId.trim().length === 0 ? "Inserire un device ID per vedere i dati." : "Premere Aggiorna dati." }}
                </p>
                <p v-else-if="telemetryState.kind === 'loading'" class="empty-state">Caricamento…</p>
                <ErrorBanner
                    v-else-if="telemetryState.kind === 'error'"
                    :error="telemetryState.error"
                    retry-label="Riprova"
                    @retry="refresh"
                />
                <p v-else-if="telemetryState.data.length === 0" class="empty-state">
                    Nessun record nella finestra selezionata.
                </p>
                <div v-else class="table-wrapper" tabindex="0" role="region" aria-label="Tabella telemetrie, scorrevole orizzontalmente">
                    <table class="data-table">
                        <caption class="sr-only">Telemetrie del dispositivo</caption>
                        <thead>
                            <tr>
                                <th>Timestamp</th>
                                <th>Evento</th>
                                <th>Stato</th>
                                <th class="numeric">Acqua (ml)</th>
                                <th class="numeric">Caffè (g)</th>
                                <th class="numeric">Temperatura (°C)</th>
                                <th class="numeric">Espressi</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr v-for="item in telemetryState.data" :key="item.timestamp">
                                <td>{{ formatTimestamp(item.timestamp) }}</td>
                                <td>{{ item.event }}</td>
                                <td>{{ item.state }}</td>
                                <td class="numeric">{{ formatNumber(item.waterMl) }}</td>
                                <td class="numeric">{{ formatNumber(item.coffeeG) }}</td>
                                <td class="numeric">{{ formatNumber(item.temperatureC) }}</td>
                                <td class="numeric">{{ formatNumber(item.espressosBrewed) }}</td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>
        </section>

        <section class="card" aria-labelledby="aggregate-title">
            <div class="section-heading">
                <div>
                    <h2 id="aggregate-title">Aggregate</h2>
                    <p class="section-note">Barra: media. Whiskers: minimo e massimo.</p>
                </div>
            </div>
            <div aria-live="polite" aria-atomic="true">
                <p v-if="aggregateState.kind === 'idle'" class="empty-state">
                    {{ deviceId.trim().length === 0 ? "Inserire un device ID per vedere i dati." : "Premere Aggiorna dati." }}
                </p>
                <p v-else-if="aggregateState.kind === 'loading'" class="empty-state">Caricamento…</p>
                <ErrorBanner
                    v-else-if="aggregateState.kind === 'error'"
                    :error="aggregateState.error"
                    retry-label="Riprova"
                    @retry="refresh"
                />
                <p v-else-if="aggregateState.data.length === 0" class="empty-state">
                    Nessun bucket nella finestra. Allargare l'intervallo e riprovare.
                </p>
                <template v-else>
                    <div
                        class="chart-container"
                        tabindex="0"
                        role="region"
                        aria-label="Grafico aggregati, scorrevole orizzontalmente"
                        v-html="aggregateChart"
                    ></div>
                    <div class="table-wrapper" tabindex="0" role="region" aria-label="Tabella aggregati, scorrevole orizzontalmente">
                        <table class="data-table">
                            <caption class="sr-only">Bucket aggregati per {{ METRIC_LABELS[metric] }}</caption>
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
                                <tr v-for="row in aggregateRows" :key="row.bucketStart">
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
    </form>
</template>

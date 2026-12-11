import {
  NETWORK_ERROR_MESSAGE,
  REQUEST_TIMEOUT_MESSAGE,
} from "./api";
import type {
  AggregateMetric,
  AggregateResponse,
  ApiError,
  ApiResult,
  HealthResponse,
  OnboardListResponse,
  OnboardRow,
  ShadowView,
  TelemetryBucket,
  TelemetryItem,
} from "./api";
import { bucketBars } from "./charts";
import { formatNumber, formatTimestamp } from "./formatting";

const FIELD_LABELS = {
  event: "Evento",
  state: "Stato",
  timestamp: "Timestamp",
  waterMl: "Acqua (ml)",
  coffeeG: "Caffè (g)",
  temperatureC: "Temperatura (°C)",
  espressosBrewed: "Espressi",
  bucketStart: "Inizio bucket",
  count: "Campioni",
  avg: "Media",
  min: "Min",
  max: "Max",
} as const;

export interface UI {
  readonly form: HTMLFormElement;
  readonly deviceInput: HTMLInputElement;
  readonly refreshButton: HTMLButtonElement;
  readonly healthPill: HTMLElement;
  readonly lastUpdated: HTMLElement;
  readonly latestContent: HTMLElement;
  readonly latestTitle: HTMLElement;
  readonly fromInput: HTMLInputElement;
  readonly toInput: HTMLInputElement;
  readonly telemetryContent: HTMLElement;
  readonly telemetryTitle: HTMLElement;
  readonly telemetryPanel: HTMLElement;
  readonly bucketInput: HTMLInputElement;
  readonly bucketPreset: HTMLSelectElement;
  readonly bucketHint: HTMLElement;
  readonly metricSelect: HTMLSelectElement;
  readonly aggregateContent: HTMLElement;
  readonly aggregateTitle: HTMLElement;
  readonly onboardKeyInput: HTMLInputElement;
  readonly onboardKeyToggle: HTMLButtonElement;
  readonly onboardDeviceInput: HTMLInputElement;
  readonly onboardAddButton: HTMLButtonElement;
  readonly onboardForm: HTMLFormElement;
  readonly onboardLoadButton: HTMLButtonElement;
  readonly onboardContent: HTMLElement;
  readonly onboardNotice: HTMLElement;
  readonly onboardTitle: HTMLElement;
  readonly shadowTitle: HTMLElement;
  readonly shadowLoadButton: HTMLButtonElement;
  readonly shadowForm: HTMLFormElement;
  readonly shadowPower: HTMLSelectElement;
  readonly shadowWater: HTMLInputElement;
  readonly shadowCoffee: HTMLInputElement;
  readonly shadowBrew: HTMLInputElement;
  readonly shadowApply: HTMLButtonElement;
  readonly shadowNotice: HTMLElement;
  readonly shadowContent: HTMLElement;
}

function requiredElement<T extends Element>(
  root: ParentNode,
  selector: string,
): T {
  const element = root.querySelector(selector);
  if (element === null) {
    throw new Error(`Elemento UI mancante: ${selector}`);
  }
  return element as T;
}

export function buildUI(root: HTMLElement): UI {
  root.innerHTML = `
    <header class="app-header">
      <div class="header-main">
        <div>
          <p class="eyebrow">Pannello dispositivo</p>
          <h1>nExpressed Telemetrie</h1>
          <p class="page-subtitle">Telemetria e stato delle macchine caffè connesse</p>
        </div>
        <div class="header-status">
          <span id="health-pill" class="status-pill status-pill--loading" role="status">Verifica servizio…</span>
          <p id="last-updated" class="last-updated">Aggiornato alle --:--</p>
        </div>
      </div>
    </header>

    <main class="dashboard">
      <section class="card" aria-labelledby="latest-title">
        <div class="section-heading">
          <h2 id="latest-title" tabindex="-1">Ultimo stato</h2>
        </div>
        <div id="latest-content" role="status" aria-live="polite" aria-atomic="true"></div>
      </section>

      <form id="device-form" class="card query-panel" aria-label="Filtri telemetria" novalidate>
        <div class="controls query-controls">
          <label class="field field--device" for="device-id">
            <span>Device ID</span>
            <input id="device-id" name="deviceId" placeholder="es. nesxpressed-device-0001" required spellcheck="false" autocomplete="off" />
          </label>
          <label class="field" for="from">
            <span>Da</span>
            <input id="from" name="from" type="datetime-local" required />
          </label>
          <label class="field" for="to">
            <span>A</span>
            <input id="to" name="to" type="datetime-local" required />
          </label>
          <div class="field field--bucket">
            <label for="bucket-preset">Bucket</label>
            <div class="bucket-controls">
              <select id="bucket-preset" aria-label="Preset bucket">
                <option value="60" selected>1 min</option>
                <option value="300">5 min</option>
                <option value="900">15 min</option>
                <option value="custom">Personalizzato</option>
              </select>
              <input id="bucket" name="bucket" type="number" min="1" step="1" value="60" aria-label="Bucket personalizzato in secondi" hidden required />
            </div>
            <p id="bucket-hint" class="field-hint" aria-live="polite"></p>
          </div>
          <label class="field" for="metric">
            <span>Metrica</span>
            <select id="metric" name="metric">
              <option value="temperatureC" selected>${FIELD_LABELS.temperatureC}</option>
              <option value="waterMl">${FIELD_LABELS.waterMl}</option>
              <option value="coffeeG">${FIELD_LABELS.coffeeG}</option>
              <option value="espressosBrewed">${FIELD_LABELS.espressosBrewed}</option>
            </select>
          </label>
          <button id="refresh-button" type="submit">Aggiorna dati</button>
        </div>
      </form>

      <section id="telemetry-panel" class="card" aria-labelledby="telemetry-title">
        <div class="section-heading">
          <div>
            <h2 id="telemetry-title" tabindex="-1">Telemetria</h2>
            <p class="section-note">Massimo 100 record, più recenti in cima.</p>
          </div>
        </div>
        <div id="telemetry-content" role="status" aria-live="polite" aria-atomic="true"></div>
      </section>

      <section class="card" aria-labelledby="aggregate-title">
        <div class="section-heading">
          <div>
            <h2 id="aggregate-title" tabindex="-1">Aggregate</h2>
            <p class="section-note">Barra: media. Whiskers: minimo e massimo.</p>
          </div>
        </div>
        <div id="aggregate-content" role="status" aria-live="polite" aria-atomic="true"></div>
      </section>

      <section class="card" aria-labelledby="onboard-title">
        <div class="section-heading">
          <div>
            <h2 id="onboard-title" tabindex="-1">Onboard list <span class="admin-badge">Admin</span></h2>
            <p class="section-note">Dispositivi ammessi al provisioning.</p>
            <p class="section-note">Le azioni modificano la tabella onboard del backend.</p>
          </div>
        </div>
        <div class="controls onboard-controls">
          <div class="field">
            <label for="onboard-key">Chiave admin</label>
            <div class="key-controls">
              <input id="onboard-key" type="password" autocomplete="off" spellcheck="false" placeholder="X-Admin-Key" aria-describedby="onboard-key-hint" />
              <button id="onboard-key-toggle" type="button" class="secondary-button" aria-label="Mostra chiave admin" aria-pressed="false">Mostra</button>
            </div>
            <p id="onboard-key-hint" class="field-hint">La chiave resta in memoria, non viene salvata.</p>
          </div>
          <button id="onboard-load-button" type="button" class="secondary-button">Carica</button>
        </div>
        <form id="onboard-form" class="controls onboard-controls">
          <label class="field field--device" for="onboard-device-id">
            <span>Device ID da aggiungere</span>
            <input id="onboard-device-id" name="onboardDeviceId" autocomplete="off" spellcheck="false" placeholder="nesxpressed-device-0002" aria-describedby="onboard-device-hint" />
            <span id="onboard-device-hint" class="field-hint">1–128 caratteri: lettere, cifre, : _ -</span>
          </label>
          <button id="onboard-add-button" type="submit">Aggiungi</button>
        </form>
        <div id="onboard-notice"></div>
        <div id="onboard-content" role="status" aria-live="polite" aria-atomic="true"></div>
      </section>

      <section class="card" aria-labelledby="shadow-title">
        <div class="section-heading">
          <div>
            <h2 id="shadow-title" tabindex="-1">Comandi macchina <span class="admin-badge">Admin</span></h2>
            <p class="section-note">Digital twin: desired state per il device del campo Device ID.</p>
            <p class="section-note">Usa la chiave admin inserita nel pannello onboard.</p>
          </div>
        </div>
        <div class="controls onboard-controls">
          <button id="shadow-load-button" type="button" class="secondary-button">Carica shadow</button>
        </div>
        <form id="shadow-form" class="controls onboard-controls" novalidate>
          <label class="field" for="shadow-power">
            <span>Accensione</span>
            <select id="shadow-power" aria-label="Accensione desired">
              <option value="" selected>— invariato</option>
              <option value="on">on</option>
              <option value="off">off</option>
            </select>
          </label>
          <label class="field" for="shadow-water">
            <span>Acqua target (ml)</span>
            <input id="shadow-water" type="number" min="0" step="1" placeholder="es. 900" inputmode="numeric" />
          </label>
          <label class="field" for="shadow-coffee">
            <span>Caffè target (g)</span>
            <input id="shadow-coffee" type="number" min="0" step="1" placeholder="es. 200" inputmode="numeric" />
          </label>
          <label class="field field--check" for="shadow-brew">
            <input id="shadow-brew" type="checkbox" />
            <span>Espresso (one-shot)</span>
          </label>
          <button id="shadow-apply" type="submit">Invia desired</button>
        </form>
        <div id="shadow-notice"></div>
        <div id="shadow-content" role="status" aria-live="polite" aria-atomic="true"></div>
      </section>
    </main>
  `;

  return {
    form: requiredElement<HTMLFormElement>(root, "#device-form"),
    deviceInput: requiredElement<HTMLInputElement>(root, "#device-id"),
    refreshButton: requiredElement<HTMLButtonElement>(root, "#refresh-button"),
    healthPill: requiredElement<HTMLElement>(root, "#health-pill"),
    lastUpdated: requiredElement<HTMLElement>(root, "#last-updated"),
    latestContent: requiredElement<HTMLElement>(root, "#latest-content"),
    latestTitle: requiredElement<HTMLElement>(root, "#latest-title"),
    fromInput: requiredElement<HTMLInputElement>(root, "#from"),
    toInput: requiredElement<HTMLInputElement>(root, "#to"),
    telemetryContent: requiredElement<HTMLElement>(root, "#telemetry-content"),
    telemetryTitle: requiredElement<HTMLElement>(root, "#telemetry-title"),
    telemetryPanel: requiredElement<HTMLElement>(root, "#telemetry-panel"),
    bucketInput: requiredElement<HTMLInputElement>(root, "#bucket"),
    bucketPreset: requiredElement<HTMLSelectElement>(root, "#bucket-preset"),
    bucketHint: requiredElement<HTMLElement>(root, "#bucket-hint"),
    metricSelect: requiredElement<HTMLSelectElement>(root, "#metric"),
    aggregateContent: requiredElement<HTMLElement>(root, "#aggregate-content"),
    aggregateTitle: requiredElement<HTMLElement>(root, "#aggregate-title"),
    onboardKeyInput: requiredElement<HTMLInputElement>(root, "#onboard-key"),
    onboardKeyToggle: requiredElement<HTMLButtonElement>(root, "#onboard-key-toggle"),
    onboardDeviceInput: requiredElement<HTMLInputElement>(root, "#onboard-device-id"),
    onboardAddButton: requiredElement<HTMLButtonElement>(root, "#onboard-add-button"),
    onboardForm: requiredElement<HTMLFormElement>(root, "#onboard-form"),
    onboardLoadButton: requiredElement<HTMLButtonElement>(root, "#onboard-load-button"),
    onboardContent: requiredElement<HTMLElement>(root, "#onboard-content"),
    onboardNotice: requiredElement<HTMLElement>(root, "#onboard-notice"),
    onboardTitle: requiredElement<HTMLElement>(root, "#onboard-title"),
    shadowTitle: requiredElement<HTMLElement>(root, "#shadow-title"),
    shadowLoadButton: requiredElement<HTMLButtonElement>(root, "#shadow-load-button"),
    shadowForm: requiredElement<HTMLFormElement>(root, "#shadow-form"),
    shadowPower: requiredElement<HTMLSelectElement>(root, "#shadow-power"),
    shadowWater: requiredElement<HTMLInputElement>(root, "#shadow-water"),
    shadowCoffee: requiredElement<HTMLInputElement>(root, "#shadow-coffee"),
    shadowBrew: requiredElement<HTMLInputElement>(root, "#shadow-brew"),
    shadowApply: requiredElement<HTMLButtonElement>(root, "#shadow-apply"),
    shadowNotice: requiredElement<HTMLElement>(root, "#shadow-notice"),
    shadowContent: requiredElement<HTMLElement>(root, "#shadow-content"),
  };
}

function messageParagraph(message: string, className: string): HTMLParagraphElement {
  const paragraph = document.createElement("p");
  paragraph.className = className;
  paragraph.textContent = message;
  return paragraph;
}

export function renderLoading(element: HTMLElement, message = "Caricamento…"): void {
  element.replaceChildren(messageParagraph(message, "empty-state"));
}

export function renderError(
  element: HTMLElement,
  error: ApiError,
  onRetry?: () => void,
  friendlyMessage?: string,
): void {
  const banner = document.createElement("div");
  banner.className = "error-banner";
  const title = document.createElement("strong");
  title.textContent =
    error.status === 0
      ? error.message === REQUEST_TIMEOUT_MESSAGE
        ? "Tempo scaduto"
        : "Backend non raggiungibile"
      : `Errore HTTP ${error.status}`;
  const message = document.createElement("span");
  message.textContent =
    error.status === 0
      ? error.message === REQUEST_TIMEOUT_MESSAGE
        ? REQUEST_TIMEOUT_MESSAGE
        : NETWORK_ERROR_MESSAGE
      : (friendlyMessage ?? error.message);
  banner.append(title, message);
  if (friendlyMessage !== undefined && friendlyMessage !== error.message) {
    const detail = document.createElement("small");
    detail.className = "error-detail";
    detail.textContent = `Dettaglio: ${error.message}`;
    banner.append(detail);
  }
  if (onRetry !== undefined) {
    const retryButton = document.createElement("button");
    retryButton.type = "button";
    retryButton.className = "secondary-button error-retry";
    retryButton.textContent = "Riprova";
    retryButton.addEventListener("click", onRetry);
    banner.append(retryButton);
  }
  element.replaceChildren(banner);
}

export function renderHealthLoading(pill: HTMLElement): void {
  pill.className = "status-pill status-pill--loading";
  pill.textContent = "Verifica servizio…";
  pill.removeAttribute("title");
}

export function renderHealth(
  pill: HTMLElement,
  result: ApiResult<HealthResponse>,
): void {
  if (result.ok) {
    pill.className = "status-pill status-pill--ok";
    pill.textContent = "Servizio OK";
    pill.removeAttribute("title");
    return;
  }

  pill.className = "status-pill status-pill--error";
  pill.textContent =
    result.error.status === 0
      ? "Servizio non raggiungibile"
      : "Servizio non disponibile";
  pill.title =
    result.error.status === 0
      ? result.error.message === REQUEST_TIMEOUT_MESSAGE
        ? REQUEST_TIMEOUT_MESSAGE
        : NETWORK_ERROR_MESSAGE
      : `HTTP ${result.error.status}: ${result.error.message}`;
}

function createDefinitionList(
  rows: readonly { label: string; value: string; numeric?: boolean }[],
): HTMLDListElement {
  const list = document.createElement("dl");
  list.className = "latest-grid";
  for (const row of rows) {
    const group = document.createElement("div");
    group.className = "latest-item";
    const term = document.createElement("dt");
    term.textContent = row.label;
    const description = document.createElement("dd");
    description.textContent = row.value;
    if (row.numeric === true) {
      description.className = "numeric-value";
    }
    group.append(term, description);
    list.append(group);
  }
  return list;
}

const TELEMETRY_ERROR_MESSAGES: Readonly<Record<number, string>> = {
  404: "Device o dati non trovati",
  422: "Parametri della richiesta non validi",
  500: "Errore interno del backend",
};

function renderTelemetryError(
  element: HTMLElement,
  error: ApiError,
  onRetry?: () => void,
): void {
  renderError(element, error, onRetry, TELEMETRY_ERROR_MESSAGES[error.status]);
}

export function renderLatest(
  element: HTMLElement,
  result: ApiResult<TelemetryItem>,
  onRetry?: () => void,
): void {
  if (!result.ok) {
    if (result.error.status === 404) {
      element.replaceChildren(
        messageParagraph("Nessun dato per il device", "empty-state"),
      );
    } else {
      renderTelemetryError(element, result.error, onRetry);
    }
    return;
  }

  const item = result.data;
  const rows: { label: string; value: string; numeric?: boolean }[] = [
    { label: FIELD_LABELS.event, value: item.event || "--" },
    { label: FIELD_LABELS.state, value: item.state || "--" },
    { label: FIELD_LABELS.timestamp, value: formatTimestamp(item.timestamp) },
  ];
  const addNumericField = (label: string, value: number | undefined): void => {
    if (value !== undefined) {
      rows.push({ label, value: formatNumber(value), numeric: true });
    }
  };
  addNumericField(FIELD_LABELS.waterMl, item.waterMl);
  addNumericField(FIELD_LABELS.coffeeG, item.coffeeG);
  addNumericField(FIELD_LABELS.temperatureC, item.temperatureC);
  addNumericField(FIELD_LABELS.espressosBrewed, item.espressosBrewed);
  element.replaceChildren(createDefinitionList(rows));
}

interface Column<T> {
  readonly label: string;
  readonly value: (row: T) => string;
  readonly numeric?: boolean;
}

function createTable<T>(
  rows: readonly T[],
  columns: readonly Column<T>[],
  captionText: string,
): HTMLTableElement {
  const table = document.createElement("table");
  table.className = "data-table";
  const caption = document.createElement("caption");
  caption.className = "sr-only";
  caption.textContent = captionText;
  table.append(caption);

  const head = document.createElement("thead");
  const headerRow = document.createElement("tr");
  for (const column of columns) {
    const header = document.createElement("th");
    header.scope = "col";
    header.textContent = column.label;
    if (column.numeric === true) {
      header.className = "numeric";
    }
    headerRow.append(header);
  }
  head.append(headerRow);
  table.append(head);

  const body = document.createElement("tbody");
  for (const row of rows) {
    const tableRow = document.createElement("tr");
    for (const column of columns) {
      const cell = document.createElement("td");
      cell.textContent = column.value(row);
      if (column.numeric === true) {
        cell.className = "numeric";
      }
      tableRow.append(cell);
    }
    body.append(tableRow);
  }
  table.append(body);
  return table;
}

function makeScrollRegion(element: HTMLElement, label: string): void {
  element.tabIndex = 0;
  element.setAttribute("role", "region");
  element.setAttribute("aria-label", label);
}

function tableContainer(table: HTMLTableElement, label: string): HTMLDivElement {
  const container = document.createElement("div");
  container.className = "table-wrapper";
  makeScrollRegion(container, label);
  container.append(table);
  return container;
}



export function renderAggregate(
  element: HTMLElement,
  result: ApiResult<AggregateResponse>,
  metric: AggregateMetric,
  onRetry?: () => void,
): void {
  if (!result.ok) {
    renderTelemetryError(element, result.error, onRetry);
    return;
  }
  const buckets = result.data.buckets;
  if (buckets.length === 0) {
    element.replaceChildren(
      messageParagraph(
        "Nessun bucket nella finestra. Allargare l'intervallo e riprovare.",
        "empty-state",
      ),
    );
    return;
  }

  const chartContainer = document.createElement("div");
  chartContainer.className = "chart-container";
  makeScrollRegion(chartContainer, "Grafico aggregati, scorrevole orizzontalmente");
  chartContainer.innerHTML = bucketBars(buckets, metric);

  const statistics = (bucket: TelemetryBucket) => bucket[metric];
  const table = createTable<TelemetryBucket>(
    buckets,
    [
      { label: FIELD_LABELS.bucketStart, value: (bucket) => formatTimestamp(bucket.bucketStart) },
      { label: FIELD_LABELS.count, numeric: true, value: (bucket) => formatNumber(bucket.count, 0) },
      { label: FIELD_LABELS.avg, numeric: true, value: (bucket) => formatNumber(statistics(bucket)?.avg) },
      { label: FIELD_LABELS.min, numeric: true, value: (bucket) => formatNumber(statistics(bucket)?.min) },
      { label: FIELD_LABELS.max, numeric: true, value: (bucket) => formatNumber(statistics(bucket)?.max) },
    ],
    `Bucket aggregati per ${FIELD_LABELS[metric]}`,
  );
  element.replaceChildren(
    chartContainer,
    tableContainer(table, "Tabella aggregati, scorrevole orizzontalmente"),
  );
}

export function renderNotice(
  element: HTMLElement,
  message: string,
  alert = false,
): void {
  const notice = messageParagraph(message, "empty-state");
  if (alert) {
    notice.setAttribute("role", "alert");
  }
  element.replaceChildren(notice);
}

export function clearNotice(element: HTMLElement): void {
  element.replaceChildren();
}

const ONBOARD_ERROR_MESSAGES: Readonly<Record<number, string>> = {
  400: "Formato deviceId non valido",
  401: "Chiave admin non valida",
  404: "Riga già assente",
  409: "deviceId già in lista",
  503: "API admin disabilitata sul backend",
};

const SHADOW_ERROR_MESSAGES: Readonly<Record<number, string>> = {
  400: "Campi desired non validi",
  401: "Chiave admin non valida",
  404: "Nessuno shadow per il device",
  503: "API shadow disabilitata sul backend",
};

export function renderShadowError(
  element: HTMLElement,
  error: ApiError,
  onRetry?: () => void,
): void {
  renderError(
    element,
    error,
    onRetry,
    SHADOW_ERROR_MESSAGES[error.status],
  );
}

export function renderOnboardError(
  element: HTMLElement,
  error: ApiError,
  onRetry?: () => void,
): void {
  renderError(
    element,
    error,
    onRetry,
    ONBOARD_ERROR_MESSAGES[error.status],
  );
}

export interface OnboardHandlers {
  readonly onDelete: (deviceId: string) => void;
  readonly onSelectDevice: (deviceId: string) => void;
}

function statusBadge(status: OnboardRow["status"]): HTMLSpanElement {
  const badge = document.createElement("span");
  badge.className = `status-badge ${status}`;
  badge.textContent = status;
  return badge;
}

export function renderOnboard(
  element: HTMLElement,
  result: ApiResult<OnboardListResponse>,
  handlers: OnboardHandlers,
  onRetry?: () => void,
): void {
  if (!result.ok) {
    renderOnboardError(element, result.error, onRetry);
    return;
  }
  const rows = result.data.items;
  if (rows.length === 0) {
    renderNotice(
      element,
      "Lista onboard vuota: aggiungere un device con la chiave admin.",
    );
    return;
  }

  const table = document.createElement("table");
  table.className = "data-table onboard-table";
  const caption = document.createElement("caption");
  caption.className = "sr-only";
  caption.textContent = "Dispositivi in lista di onboarding";
  table.append(caption);

  const head = document.createElement("thead");
  const headerRow = document.createElement("tr");
  for (const label of ["deviceId", "status", "createdAt", "claimedAt"]) {
    const header = document.createElement("th");
    header.scope = "col";
    header.textContent = label;
    headerRow.append(header);
  }
  const actionHeader = document.createElement("th");
  actionHeader.scope = "col";
  const actionLabel = document.createElement("span");
  actionLabel.className = "sr-only";
  actionLabel.textContent = "Azioni";
  actionHeader.append(actionLabel);
  headerRow.append(actionHeader);
  head.append(headerRow);
  table.append(head);

  const body = document.createElement("tbody");
  for (const row of rows) {
    const tableRow = document.createElement("tr");

    const deviceCell = document.createElement("td");
    deviceCell.className = "onboard-device";
    const deviceLabel = document.createElement("span");
    deviceLabel.textContent = row.deviceId;
    const selectButton = document.createElement("button");
    selectButton.type = "button";
    selectButton.className = "secondary-button row-action";
    selectButton.textContent = "Usa per telemetria";
    selectButton.setAttribute("aria-label", `Seleziona ${row.deviceId}`);
    selectButton.addEventListener("click", () => {
      handlers.onSelectDevice(row.deviceId);
    });
    deviceCell.append(deviceLabel, selectButton);

    const statusCell = document.createElement("td");
    statusCell.append(statusBadge(row.status));

    const createdCell = document.createElement("td");
    createdCell.textContent = formatTimestamp(row.createdAt);

    const claimedCell = document.createElement("td");
    claimedCell.textContent =
      row.claimedAt === null ? "—" : formatTimestamp(row.claimedAt);

    const actionCell = document.createElement("td");
    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "secondary-button danger-button";
    deleteButton.textContent = "Elimina";
    deleteButton.setAttribute("aria-label", `Elimina ${row.deviceId}`);
    deleteButton.addEventListener("click", () => {
      handlers.onDelete(row.deviceId);
    });
    actionCell.append(deleteButton);

    tableRow.append(deviceCell, statusCell, createdCell, claimedCell, actionCell);
    body.append(tableRow);
  }
  table.append(body);
  element.replaceChildren(
    tableContainer(table, "Tabella onboard, scorrevole orizzontalmente"),
  );
}

const SHADOW_DESIRED_LABELS: Readonly<Record<string, string>> = {
  power: "Accensione",
  waterMl: "Acqua target (ml)",
  coffeeG: "Caffè target (g)",
  brew: "Espresso",
};

const SHADOW_REPORTED_LABELS: Readonly<Record<string, string>> = {
  state: "Stato",
  waterMl: "Acqua (ml)",
  coffeeG: "Caffè (g)",
  temperatureC: "Temperatura (°C)",
  espressosBrewed: "Espressi",
  updatedAt: "Aggiornato",
};

interface ShadowRow {
  label: string;
  value: string;
  numeric?: boolean;
}

function shadowRow(
  key: string,
  label: string,
  value: unknown,
): ShadowRow {
  if (key === "brew") {
    return { label, value: value === true ? "richiesto" : String(value) };
  }
  if (key === "updatedAt") {
    return {
      label,
      value: typeof value === "string" ? formatTimestamp(value) : String(value),
    };
  }
  if (typeof value === "number") {
    return {
      label,
      value: formatNumber(value),
      ...(key === "power" || key === "state" ? {} : { numeric: true }),
    };
  }
  return { label, value: String(value) };
}

function shadowSection(
  labels: Readonly<Record<string, string>>,
  state: Readonly<Record<string, unknown>> | null,
  emptyMessage: string,
): HTMLElement[] {
  if (state === null) {
    return [messageParagraph(emptyMessage, "empty-state")];
  }
  const rows: ShadowRow[] = [];
  for (const [key, label] of Object.entries(labels)) {
    if (Object.hasOwn(state, key)) {
      rows.push(shadowRow(key, label, state[key]));
    }
  }
  if (rows.length === 0) {
    return [messageParagraph(emptyMessage, "empty-state")];
  }
  return [createDefinitionList(rows)];
}

/** Renders desired and reported shadow sections with their labels. */
export function renderShadow(
  element: HTMLElement,
  result: ApiResult<ShadowView>,
  onRetry?: () => void,
): void {
  if (!result.ok) {
    renderShadowError(element, result.error, onRetry);
    return;
  }
  const view = result.data;

  const wrapper = document.createElement("div");
  wrapper.className = "shadow-state";
  wrapper.append(
    messageParagraph(
      view.version === null
        ? "Versione shadow non disponibile."
        : `Versione shadow: ${formatNumber(view.version, 0)}`,
      "section-note",
    ),
    messageParagraph("Desired (obiettivo cloud)", "section-note"),
    ...shadowSection(
      SHADOW_DESIRED_LABELS,
      view.desired,
      "Nessuno stato desired.",
    ),
    messageParagraph("Reported (stato macchina)", "section-note"),
    ...shadowSection(
      SHADOW_REPORTED_LABELS,
      view.reported,
      "La macchina non ha ancora riportato lo stato.",
    ),
  );

  element.replaceChildren(wrapper);
}

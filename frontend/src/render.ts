import type {
  AggregateMetric,
  AggregateResponse,
  ApiError,
  ApiResult,
  HealthResponse,
  TelemetryBucket,
  TelemetryItem,
  TelemetryResponse,
} from "./api";
import { bucketBars, sparkline } from "./charts";
import { formatNumber, formatTimestamp } from "./formatting";

export interface UI {
  readonly form: HTMLFormElement;
  readonly deviceInput: HTMLInputElement;
  readonly refreshButton: HTMLButtonElement;
  readonly healthPill: HTMLElement;
  readonly latestContent: HTMLElement;
  readonly fromInput: HTMLInputElement;
  readonly toInput: HTMLInputElement;
  readonly telemetryContent: HTMLElement;
  readonly bucketInput: HTMLInputElement;
  readonly metricSelect: HTMLSelectElement;
  readonly aggregateContent: HTMLElement;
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
        </div>
        <span id="health-pill" class="status-pill status-pill--loading" role="status">Verifica servizio…</span>
      </div>
      <form id="device-form" class="controls device-controls">
        <label class="field field--device" for="device-id">
          <span>Device ID</span>
          <input id="device-id" name="deviceId" value="nesxpressed-device-0001" required spellcheck="false" autocomplete="off" />
        </label>
        <button id="refresh-button" type="submit">Aggiorna</button>
      </form>
    </header>

    <main class="dashboard">
      <section class="card" aria-labelledby="latest-title">
        <div class="section-heading">
          <h2 id="latest-title">Ultimo stato</h2>
        </div>
        <div id="latest-content"></div>
      </section>

      <section class="card" aria-labelledby="window-title">
        <div class="section-heading">
          <div>
            <h2 id="window-title">Finestra temporale</h2>
            <p class="section-note">Massimo 100 record, più recenti in cima.</p>
          </div>
        </div>
        <div class="controls window-controls">
          <label class="field" for="from">
            <span>Da</span>
            <input id="from" type="datetime-local" required />
          </label>
          <label class="field" for="to">
            <span>A</span>
            <input id="to" type="datetime-local" required />
          </label>
        </div>
        <div id="telemetry-content"></div>
      </section>

      <section class="card" aria-labelledby="aggregate-title">
        <div class="section-heading">
          <div>
            <h2 id="aggregate-title">Aggregate</h2>
            <p class="section-note">Barra: media. Whiskers: minimo e massimo.</p>
          </div>
        </div>
        <div class="controls aggregate-controls">
          <label class="field" for="bucket">
            <span>Bucket (secondi)</span>
            <input id="bucket" type="number" min="1" step="1" value="60" required />
          </label>
          <label class="field" for="metric">
            <span>Metrica</span>
            <select id="metric">
              <option value="temperatureC" selected>temperatureC</option>
              <option value="waterMl">waterMl</option>
              <option value="coffeeG">coffeeG</option>
              <option value="espressosBrewed">espressosBrewed</option>
            </select>
          </label>
        </div>
        <div id="aggregate-content"></div>
      </section>
    </main>
  `;

  return {
    form: requiredElement<HTMLFormElement>(root, "#device-form"),
    deviceInput: requiredElement<HTMLInputElement>(root, "#device-id"),
    refreshButton: requiredElement<HTMLButtonElement>(root, "#refresh-button"),
    healthPill: requiredElement<HTMLElement>(root, "#health-pill"),
    latestContent: requiredElement<HTMLElement>(root, "#latest-content"),
    fromInput: requiredElement<HTMLInputElement>(root, "#from"),
    toInput: requiredElement<HTMLInputElement>(root, "#to"),
    telemetryContent: requiredElement<HTMLElement>(root, "#telemetry-content"),
    bucketInput: requiredElement<HTMLInputElement>(root, "#bucket"),
    metricSelect: requiredElement<HTMLSelectElement>(root, "#metric"),
    aggregateContent: requiredElement<HTMLElement>(root, "#aggregate-content"),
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

export function renderError(element: HTMLElement, error: ApiError): void {
  const banner = document.createElement("div");
  banner.className = "error-banner";
  banner.setAttribute("role", "alert");
  const title = document.createElement("strong");
  title.textContent =
    error.status === 0 ? "Errore di rete" : `Errore HTTP ${error.status}`;
  const message = document.createElement("span");
  message.textContent = error.message;
  banner.append(title, message);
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
      ? result.error.message
      : `HTTP ${result.error.status}: ${result.error.message}`;
}

function createDefinitionList(rows: readonly { label: string; value: string }[]): HTMLDListElement {
  const list = document.createElement("dl");
  list.className = "latest-grid";
  for (const row of rows) {
    const group = document.createElement("div");
    group.className = "latest-item";
    const term = document.createElement("dt");
    term.textContent = row.label;
    const description = document.createElement("dd");
    description.textContent = row.value;
    if (["waterMl", "coffeeG", "temperatureC", "espressosBrewed"].some((field) => row.label.startsWith(field))) {
      description.className = "numeric-value";
    }
    group.append(term, description);
    list.append(group);
  }
  return list;
}

export function renderLatest(
  element: HTMLElement,
  result: ApiResult<TelemetryItem>,
): void {
  if (!result.ok) {
    if (result.error.status === 404) {
      element.replaceChildren(
        messageParagraph("Nessun dato per il device", "empty-state"),
      );
    } else {
      renderError(element, result.error);
    }
    return;
  }

  const item = result.data;
  const rows: { label: string; value: string }[] = [
    { label: "event", value: item.event || "--" },
    { label: "state", value: item.state || "--" },
    { label: "timestamp", value: formatTimestamp(item.timestamp) },
  ];
  const addNumericField = (label: string, value: number | undefined): void => {
    if (value !== undefined) {
      rows.push({ label, value: formatNumber(value) });
    }
  };
  addNumericField("waterMl (ml)", item.waterMl);
  addNumericField("coffeeG (g)", item.coffeeG);
  addNumericField("temperatureC (°C)", item.temperatureC);
  addNumericField("espressosBrewed", item.espressosBrewed);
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

function tableContainer(table: HTMLTableElement): HTMLDivElement {
  const container = document.createElement("div");
  container.className = "table-wrapper";
  container.append(table);
  return container;
}

export function renderTelemetry(
  element: HTMLElement,
  result: ApiResult<TelemetryResponse>,
): void {
  if (!result.ok) {
    renderError(element, result.error);
    return;
  }
  const items = result.data.items;
  if (items.length === 0) {
    element.replaceChildren(
      messageParagraph("Nessun record nella finestra", "empty-state"),
    );
    return;
  }

  const chartContainer = document.createElement("div");
  chartContainer.className = "chart-container";
  chartContainer.innerHTML = sparkline(
    items.flatMap((item) =>
      typeof item.temperatureC === "number"
        ? [{ timestamp: item.timestamp, value: item.temperatureC }]
        : [],
    ),
  );

  const table = createTable<TelemetryItem>(
    items,
    [
      { label: "timestamp", value: (item) => formatTimestamp(item.timestamp) },
      { label: "event", value: (item) => item.event || "--" },
      { label: "state", value: (item) => item.state || "--" },
      { label: "waterMl", numeric: true, value: (item) => formatNumber(item.waterMl) },
      { label: "coffeeG", numeric: true, value: (item) => formatNumber(item.coffeeG) },
      { label: "temperatureC", numeric: true, value: (item) => formatNumber(item.temperatureC) },
      { label: "espressosBrewed", numeric: true, value: (item) => formatNumber(item.espressosBrewed, 0) },
    ],
    "Record di telemetria nella finestra selezionata",
  );
  element.replaceChildren(chartContainer, tableContainer(table));
}

export function renderAggregate(
  element: HTMLElement,
  result: ApiResult<AggregateResponse>,
  metric: AggregateMetric,
): void {
  if (!result.ok) {
    renderError(element, result.error);
    return;
  }
  const buckets = result.data.buckets;
  if (buckets.length === 0) {
    element.replaceChildren(
      messageParagraph("Nessun bucket nella finestra", "empty-state"),
    );
    return;
  }

  const chartContainer = document.createElement("div");
  chartContainer.className = "chart-container";
  chartContainer.innerHTML = bucketBars(buckets, metric);

  const statistics = (bucket: TelemetryBucket) => bucket[metric];
  const table = createTable<TelemetryBucket>(
    buckets,
    [
      { label: "bucketStart", value: (bucket) => formatTimestamp(bucket.bucketStart) },
      { label: "count", numeric: true, value: (bucket) => formatNumber(bucket.count, 0) },
      { label: "avg", numeric: true, value: (bucket) => formatNumber(statistics(bucket)?.avg) },
      { label: "min", numeric: true, value: (bucket) => formatNumber(statistics(bucket)?.min) },
      { label: "max", numeric: true, value: (bucket) => formatNumber(statistics(bucket)?.max) },
    ],
    `Bucket aggregati per ${metric}`,
  );
  element.replaceChildren(chartContainer, tableContainer(table));
}

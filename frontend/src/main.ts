import {
  getAggregate,
  getHealth,
  getLatest,
  getTelemetry,
  type AggregateMetric,
} from "./api";
import { dateTimeLocalToIso, toDateTimeLocalValue } from "./formatting";
import {
  buildUI,
  renderAggregate,
  renderError,
  renderHealth,
  renderHealthLoading,
  renderLatest,
  renderLoading,
  renderTelemetry,
} from "./render";
import "./style.css";

const root = document.querySelector<HTMLElement>("#app");
if (root === null) {
  throw new Error("Elemento #app mancante.");
}

const ui = buildUI(root);
const now = new Date();
ui.toInput.value = toDateTimeLocalValue(now);
ui.fromInput.value = toDateTimeLocalValue(
  new Date(now.getTime() - 24 * 60 * 60 * 1000),
);

let refreshing = false;

async function refresh(): Promise<void> {
  if (refreshing) {
    return;
  }
  refreshing = true;
  ui.refreshButton.disabled = true;
  ui.refreshButton.textContent = "Aggiornamento…";

  const deviceId = ui.deviceInput.value.trim();
  const from = dateTimeLocalToIso(ui.fromInput.value);
  const to = dateTimeLocalToIso(ui.toInput.value);
  const bucket = ui.bucketInput.valueAsNumber;
  const metric = ui.metricSelect.value as AggregateMetric;

  renderHealthLoading(ui.healthPill);
  renderLoading(ui.latestContent);
  renderLoading(ui.telemetryContent);
  renderLoading(ui.aggregateContent);

  try {
    const requests: Promise<void>[] = [
      getHealth().then((result) => {
        renderHealth(ui.healthPill, result);
      }),
      getLatest(deviceId).then((result) => {
        renderLatest(ui.latestContent, result);
      }),
    ];

    if (from === null || to === null) {
      const error = {
        status: 400,
        message: "Inserire una finestra temporale valida.",
      };
      renderError(ui.telemetryContent, error);
      renderError(ui.aggregateContent, error);
    } else if (Date.parse(from) > Date.parse(to)) {
      const error = {
        status: 400,
        message: "La data iniziale deve essere precedente o uguale a quella finale.",
      };
      renderError(ui.telemetryContent, error);
      renderError(ui.aggregateContent, error);
    } else {
      requests.push(
        getTelemetry(deviceId, from, to).then((result) => {
          renderTelemetry(ui.telemetryContent, result);
        }),
      );

      if (!Number.isSafeInteger(bucket) || bucket < 1) {
        renderError(ui.aggregateContent, {
          status: 400,
          message: "Il bucket deve essere un numero intero positivo.",
        });
      } else {
        requests.push(
          getAggregate(deviceId, from, to, bucket).then((result) => {
            renderAggregate(ui.aggregateContent, result, metric);
          }),
        );
      }
    }

    await Promise.all(requests);
  } finally {
    refreshing = false;
    ui.refreshButton.disabled = false;
    ui.refreshButton.textContent = "Aggiorna";
  }
}

ui.form.addEventListener("submit", (event) => {
  event.preventDefault();
  void refresh();
});

void refresh();

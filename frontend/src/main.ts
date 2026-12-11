import {
  addOnboardDevice,
  deleteOnboardDevice,
  getAggregate,
  getHealth,
  getLatest,
  getOnboardList,
  getShadow,
  isValidDeviceId,
  setDesiredState,
  type AggregateMetric,
  type ApiError,
  type DesiredInput,
} from "./api";
import {
  dateTimeLocalToIso,
  formatNumber,
  toDateTimeLocalValue,
} from "./formatting";
import {
  buildUI,
  clearNotice,
  renderAggregate,
  renderError,
  renderHealth,
  renderHealthLoading,
  renderLatest,
  renderLoading,
  renderNotice,
  renderOnboard,
  renderOnboardError,
  renderShadow,
  renderShadowError,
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
let pendingRefresh = false;

const timeFormatter = new Intl.DateTimeFormat("it-IT", {
  hour: "2-digit",
  minute: "2-digit",
});

const EMPTY_DEVICE_MESSAGE = "Inserire un device ID per vedere i dati.";

/** True when the focus sat inside a container that a render is about to replace. */
function focusWasInside(container: HTMLElement): boolean {
  return container.contains(document.activeElement);
}

/** Re-render destroys the focused button: move focus to the card heading instead of body. */
function restoreFocus(heading: HTMLElement, hadFocus: boolean): void {
  if (hadFocus) {
    heading.focus();
  }
}

type WindowResolution =
  | { readonly ok: true; readonly from: string; readonly to: string }
  | { readonly ok: false; readonly error: ApiError };

function resolveWindow(): WindowResolution {
  const from = dateTimeLocalToIso(ui.fromInput.value);
  const to = dateTimeLocalToIso(ui.toInput.value);
  if (from === null || to === null) {
    return {
      ok: false,
      error: { status: 400, message: "Inserire una finestra temporale valida." },
    };
  }
  if (Date.parse(from) > Date.parse(to)) {
    return {
      ok: false,
      error: {
        status: 400,
        message: "La data iniziale deve essere precedente o uguale a quella finale.",
      },
    };
  }
  return { ok: true, from, to };
}

async function loadLatest(hadFocus: boolean): Promise<void> {
  const deviceId = ui.deviceInput.value.trim();
  if (deviceId.length === 0) {
    renderNotice(ui.latestContent, EMPTY_DEVICE_MESSAGE);
    restoreFocus(ui.latestTitle, hadFocus);
    return;
  }
  const result = await getLatest(deviceId);
  renderLatest(ui.latestContent, result, retryLatest);
  restoreFocus(ui.latestTitle, hadFocus);
}

async function loadTelemetry(hadFocus: boolean): Promise<void> {
  const deviceId = ui.deviceInput.value.trim();
  if (deviceId.length === 0) {
    renderNotice(ui.telemetryContent, EMPTY_DEVICE_MESSAGE);
    restoreFocus(ui.telemetryTitle, hadFocus);
    return;
  }
  const window = resolveWindow();
  if (!window.ok) {
    renderError(ui.telemetryContent, window.error, retryTelemetry);
    restoreFocus(ui.telemetryTitle, hadFocus);
    return;
  }
  restoreFocus(ui.telemetryTitle, hadFocus);
}

async function loadAggregate(hadFocus: boolean): Promise<void> {
  const deviceId = ui.deviceInput.value.trim();
  if (deviceId.length === 0) {
    renderNotice(ui.aggregateContent, EMPTY_DEVICE_MESSAGE);
    restoreFocus(ui.aggregateTitle, hadFocus);
    return;
  }
  const window = resolveWindow();
  if (!window.ok) {
    renderError(ui.aggregateContent, window.error, retryAggregate);
    restoreFocus(ui.aggregateTitle, hadFocus);
    return;
  }
  const bucket = ui.bucketInput.valueAsNumber;
  if (!Number.isSafeInteger(bucket) || bucket < 1) {
    renderError(
      ui.aggregateContent,
      {
        status: 400,
        message: "Il bucket deve essere un numero intero positivo.",
      },
      retryAggregate,
    );
    restoreFocus(ui.aggregateTitle, hadFocus);
    return;
  }
  const metric = ui.metricSelect.value as AggregateMetric;
  const result = await getAggregate(deviceId, window.from, window.to, bucket);
  renderAggregate(ui.aggregateContent, result, metric, retryAggregate);
  restoreFocus(ui.aggregateTitle, hadFocus);
}

/** Retry re-runs only this card, reading current form values at click time. */
function retryLatest(): void {
  const hadFocus = focusWasInside(ui.latestContent);
  renderLoading(ui.latestContent);
  void loadLatest(hadFocus);
}

function retryTelemetry(): void {
  const hadFocus = focusWasInside(ui.telemetryContent);
  renderLoading(ui.telemetryContent);
  void loadTelemetry(hadFocus);
}

function retryAggregate(): void {
  const hadFocus = focusWasInside(ui.aggregateContent);
  renderLoading(ui.aggregateContent);
  void loadAggregate(hadFocus);
}

async function refresh(): Promise<void> {
  if (refreshing) {
    // Queue one deferred refresh so the latest form values are applied.
    pendingRefresh = true;
    return;
  }
  refreshing = true;
  pendingRefresh = false;
  ui.refreshButton.setAttribute("aria-disabled", "true");
  ui.refreshButton.textContent = "Aggiornamento…";

  if (ui.deviceInput.value.trim().length === 0) {
    ui.deviceInput.setAttribute("aria-invalid", "true");
  } else {
    ui.deviceInput.removeAttribute("aria-invalid");
  }

  renderHealthLoading(ui.healthPill);
  renderLoading(ui.latestContent);
  renderLoading(ui.telemetryContent);
  renderLoading(ui.aggregateContent);

  try {
    await Promise.all([
      // Health runs on every refresh, even without a device ID.
      getHealth().then((result) => {
        renderHealth(ui.healthPill, result);
      }),
      loadLatest(false),
      loadTelemetry(false),
      loadAggregate(false),
    ]);
    ui.lastUpdated.textContent = `Aggiornato alle ${timeFormatter.format(new Date())}`;
  } finally {
    refreshing = false;
    ui.refreshButton.removeAttribute("aria-disabled");
    ui.refreshButton.textContent = "Aggiorna dati";
    if (pendingRefresh) {
      pendingRefresh = false;
      void refresh();
    }
  }
}

function updateBucketHint(): void {
  const from = dateTimeLocalToIso(ui.fromInput.value);
  const to = dateTimeLocalToIso(ui.toInput.value);
  const bucket = ui.bucketInput.valueAsNumber;
  let message = "Numero di bucket non disponibile.";
  let warning = false;

  if (
    from !== null &&
    to !== null &&
    Number.isSafeInteger(bucket) &&
    bucket >= 1
  ) {
    const seconds = (Date.parse(to) - Date.parse(from)) / 1000;
    if (seconds >= 0) {
      const count = Math.ceil(seconds / bucket);
      message = `≈ ${formatNumber(count, 0)} bucket`;
      if (count > 300) {
        message +=
          ". finestra troppo fine per il bucket: allargare il bucket o restringere la finestra";
        warning = true;
      }
    }
  }

  ui.bucketHint.textContent = message;
  ui.bucketHint.classList.toggle("field-hint--warning", warning);
}

ui.bucketPreset.addEventListener("change", () => {
  const custom = ui.bucketPreset.value === "custom";
  ui.bucketInput.hidden = !custom;
  if (!custom) {
    ui.bucketInput.value = ui.bucketPreset.value;
  } else {
    ui.bucketInput.focus();
  }
  updateBucketHint();
});

for (const input of [ui.fromInput, ui.toInput, ui.bucketInput]) {
  input.addEventListener("input", updateBucketHint);
}
ui.deviceInput.addEventListener("input", () => {
  ui.deviceInput.removeAttribute("aria-invalid");
});
updateBucketHint();

ui.form.addEventListener("submit", (event) => {
  event.preventDefault();
  void refresh();
});

/** Admin key lives only in the password field, read on every call. */
function readAdminKey(): string {
  return ui.onboardKeyInput.value.trim();
}

const onboardHandlers = {
  onSelectDevice: (deviceId: string): void => {
    ui.deviceInput.value = deviceId;
    ui.telemetryPanel.scrollIntoView({ behavior: "smooth", block: "start" });
    void refresh();
  },
  onDelete: (deviceId: string): void => {
    void removeOnboardDevice(deviceId);
  },
};

let onboardLoading = false;
let onboardAdding = false;
let onboardDeleting = false;

function onboardBusy(): boolean {
  return onboardLoading || onboardAdding || onboardDeleting;
}

function updateOnboardButtons(): void {
  const busy = onboardBusy();
  for (const button of [ui.onboardLoadButton, ui.onboardAddButton]) {
    if (busy) {
      button.setAttribute("aria-disabled", "true");
    } else {
      button.removeAttribute("aria-disabled");
    }
  }
}

interface OnboardLoadOptions {
  readonly successNotice?: string;
}

async function loadOnboardList(options: OnboardLoadOptions = {}): Promise<void> {
  if (onboardBusy()) {
    return;
  }
  const adminKey = readAdminKey();
  if (adminKey.length === 0) {
    renderNotice(ui.onboardNotice, "Inserire la chiave admin.", true);
    ui.onboardKeyInput.focus();
    return;
  }

  // Capture before replaceChildren: the render destroys the focused button.
  const hadFocus = focusWasInside(ui.onboardContent);
  clearNotice(ui.onboardNotice);
  onboardLoading = true;
  updateOnboardButtons();
  ui.onboardContent.setAttribute("aria-busy", "true");
  renderLoading(ui.onboardContent);
  try {
    const result = await getOnboardList(adminKey);
    if (result.ok) {
      renderOnboard(ui.onboardContent, result, onboardHandlers, retryOnboardLoad);
    } else {
      renderOnboardError(ui.onboardContent, result.error, retryOnboardLoad);
    }
    if (options.successNotice !== undefined) {
      renderNotice(ui.onboardNotice, options.successNotice, true);
    }
    restoreFocus(ui.onboardTitle, hadFocus);
  } finally {
    onboardLoading = false;
    ui.onboardContent.removeAttribute("aria-busy");
    updateOnboardButtons();
  }
}

function retryOnboardLoad(): void {
  void loadOnboardList();
}

async function addOnboard(): Promise<void> {
  if (onboardBusy()) {
    return;
  }
  const adminKey = readAdminKey();
  if (adminKey.length === 0) {
    renderNotice(ui.onboardNotice, "Inserire la chiave admin.", true);
    ui.onboardKeyInput.focus();
    return;
  }

  const deviceId = ui.onboardDeviceInput.value.trim();
  if (!isValidDeviceId(deviceId)) {
    ui.onboardDeviceInput.setAttribute("aria-invalid", "true");
    renderNotice(
      ui.onboardNotice,
      "Formato deviceId non valido: 1-128 caratteri tra lettere, cifre, ':', '_' e '-'.",
      true,
    );
    ui.onboardDeviceInput.focus();
    return;
  }

  ui.onboardDeviceInput.removeAttribute("aria-invalid");
  clearNotice(ui.onboardNotice);
  onboardAdding = true;
  updateOnboardButtons();
  ui.onboardAddButton.textContent = "Aggiunta…";
  try {
    const result = await addOnboardDevice(adminKey, deviceId);
    if (!result.ok) {
      renderOnboardError(ui.onboardContent, result.error, () => {
        void addOnboard();
      });
      return;
    }
    ui.onboardDeviceInput.value = "";
    onboardAdding = false;
    updateOnboardButtons();
    await loadOnboardList({
      successNotice: `Device ${deviceId} aggiunto.`,
    });
  } finally {
    onboardAdding = false;
    ui.onboardAddButton.textContent = "Aggiungi";
    updateOnboardButtons();
  }
}

async function removeOnboardDevice(deviceId: string): Promise<void> {
  if (onboardBusy()) {
    return;
  }
  const adminKey = readAdminKey();
  if (adminKey.length === 0) {
    renderNotice(ui.onboardNotice, "Inserire la chiave admin.", true);
    ui.onboardKeyInput.focus();
    return;
  }
  if (!window.confirm(`Rimuovere ${deviceId} dalla onboard list?`)) {
    return;
  }

  clearNotice(ui.onboardNotice);
  onboardDeleting = true;
  updateOnboardButtons();
  try {
    const result = await deleteOnboardDevice(adminKey, deviceId);
    if (!result.ok && result.error.status !== 404) {
      renderOnboardError(ui.onboardContent, result.error, () => {
        void removeOnboardDevice(deviceId);
      });
      return;
    }
    // 404 means the row is already gone: reloading shows the current state.
    onboardDeleting = false;
    updateOnboardButtons();
    await loadOnboardList({
      successNotice: `Device ${deviceId} rimosso dalla onboard list.`,
    });
  } finally {
    onboardDeleting = false;
    updateOnboardButtons();
  }
}

ui.onboardKeyToggle.addEventListener("click", () => {
  const showKey = ui.onboardKeyInput.type === "password";
  ui.onboardKeyInput.type = showKey ? "text" : "password";
  ui.onboardKeyToggle.setAttribute("aria-pressed", String(showKey));
  ui.onboardKeyToggle.setAttribute(
    "aria-label",
    showKey ? "Nascondi chiave admin" : "Mostra chiave admin",
  );
  ui.onboardKeyToggle.textContent = showKey ? "Nascondi" : "Mostra";
});

ui.onboardDeviceInput.addEventListener("input", () => {
  ui.onboardDeviceInput.removeAttribute("aria-invalid");
});

ui.onboardForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void addOnboard();
});

ui.onboardLoadButton.addEventListener("click", () => {
  void loadOnboardList();
});

let shadowLoading = false;
let shadowApplying = false;

function shadowBusy(): boolean {
  return shadowLoading || shadowApplying;
}

function updateShadowButtons(): void {
  const busy = shadowBusy();
  for (const button of [ui.shadowLoadButton, ui.shadowApply]) {
    if (busy) {
      button.setAttribute("aria-disabled", "true");
    } else {
      button.removeAttribute("aria-disabled");
    }
  }
}

interface ShadowLoadOptions {
  readonly successNotice?: string;
}

async function loadShadow(options: ShadowLoadOptions = {}): Promise<void> {
  if (shadowBusy()) {
    return;
  }
  const deviceId = ui.deviceInput.value.trim();
  if (deviceId.length === 0) {
    renderNotice(
      ui.shadowNotice,
      "Inserire un device ID nel pannello dei filtri.",
      true,
    );
    ui.deviceInput.focus();
    return;
  }
  const adminKey = readAdminKey();
  if (adminKey.length === 0) {
    renderNotice(
      ui.shadowNotice,
      "Inserire la chiave admin nel pannello onboard.",
      true,
    );
    ui.onboardKeyInput.focus();
    return;
  }

  const hadFocus = focusWasInside(ui.shadowContent);
  clearNotice(ui.shadowNotice);
  shadowLoading = true;
  updateShadowButtons();
  ui.shadowContent.setAttribute("aria-busy", "true");
  renderLoading(ui.shadowContent);
  try {
    const result = await getShadow(adminKey, deviceId);
    if (result.ok) {
      renderShadow(ui.shadowContent, result);
    } else {
      renderShadowError(ui.shadowContent, result.error, retryShadowLoad);
    }
    if (options.successNotice !== undefined) {
      renderNotice(ui.shadowNotice, options.successNotice, true);
    }
    restoreFocus(ui.shadowTitle, hadFocus);
  } finally {
    shadowLoading = false;
    ui.shadowContent.removeAttribute("aria-busy");
    updateShadowButtons();
  }
}

function retryShadowLoad(): void {
  void loadShadow();
}

type DesiredResolution =
  | { readonly ok: true; readonly desired: DesiredInput }
  | { readonly ok: false; readonly message: string };

/** Reads the command form: empty fields are omitted from the desired state. */
function resolveDesired(): DesiredResolution {
  const power =
    ui.shadowPower.value === "on" || ui.shadowPower.value === "off"
      ? ui.shadowPower.value
      : undefined;

  const readLevel = (
    input: HTMLInputElement,
    field: string,
  ): number | undefined | string => {
    const raw = input.value.trim();
    if (raw.length === 0) {
      return undefined;
    }
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value < 0) {
      return `Il campo "${field}" deve essere un intero maggiore o uguale a 0.`;
    }
    return value;
  };

  const water = readLevel(ui.shadowWater, "Acqua target (ml)");
  if (typeof water === "string") {
    return { ok: false, message: water };
  }
  const coffee = readLevel(ui.shadowCoffee, "Caffè target (g)");
  if (typeof coffee === "string") {
    return { ok: false, message: coffee };
  }
  const brew = ui.shadowBrew.checked;

  if (
    power === undefined
    && water === undefined
    && coffee === undefined
    && !brew
  ) {
    return {
      ok: false,
      message: "Compilare almeno un campo del desired state.",
    };
  }
  return {
    ok: true,
    desired: {
      ...(power === undefined ? {} : { power }),
      ...(water === undefined ? {} : { waterMl: water }),
      ...(coffee === undefined ? {} : { coffeeG: coffee }),
      ...(brew ? { brew: true as const } : {}),
    },
  };
}

async function applyDesired(): Promise<void> {
  if (shadowBusy()) {
    return;
  }
  const deviceId = ui.deviceInput.value.trim();
  if (deviceId.length === 0) {
    renderNotice(
      ui.shadowNotice,
      "Inserire un device ID nel pannello dei filtri.",
      true,
    );
    ui.deviceInput.focus();
    return;
  }
  const adminKey = readAdminKey();
  if (adminKey.length === 0) {
    renderNotice(
      ui.shadowNotice,
      "Inserire la chiave admin nel pannello onboard.",
      true,
    );
    ui.onboardKeyInput.focus();
    return;
  }
  const resolution = resolveDesired();
  if (!resolution.ok) {
    renderNotice(ui.shadowNotice, resolution.message, true);
    return;
  }

  clearNotice(ui.shadowNotice);
  shadowApplying = true;
  updateShadowButtons();
  ui.shadowApply.textContent = "Invio…";
  try {
    const result = await setDesiredState(adminKey, deviceId, resolution.desired);
    if (!result.ok) {
      renderShadowError(ui.shadowContent, result.error, () => {
        void applyDesired();
      });
      return;
    }
    shadowApplying = false;
    updateShadowButtons();
    await loadShadow({
      successNotice: "Desired inviato alla macchina.",
    });
  } finally {
    shadowApplying = false;
    ui.shadowApply.textContent = "Invia desired";
    updateShadowButtons();
  }
}

ui.shadowForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void applyDesired();
});

ui.shadowLoadButton.addEventListener("click", () => {
  void loadShadow();
});

renderNotice(ui.onboardContent, "Inserire la chiave admin e premere Carica.");
renderNotice(
  ui.shadowContent,
  "Chiave admin (pannello onboard) e device ID nei filtri, poi Carica shadow.",
);

void refresh();

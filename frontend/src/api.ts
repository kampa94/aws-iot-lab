export interface HealthResponse {
  readonly status: string;
}

export interface TelemetryItem {
  readonly deviceId: string;
  readonly timestamp: string;
  readonly event: string;
  readonly state: string;
  readonly waterMl?: number;
  readonly coffeeG?: number;
  readonly temperatureC?: number;
  readonly espressosBrewed?: number;
  readonly expiresAt: number;
}

export interface TelemetryResponse {
  readonly items: readonly TelemetryItem[];
}

export interface NumericStatistics {
  readonly avg: number;
  readonly min: number;
  readonly max: number;
}

export type AggregateMetric =
  | "waterMl"
  | "coffeeG"
  | "temperatureC"
  | "espressosBrewed";

export interface TelemetryBucket {
  readonly bucketStart: string;
  readonly count: number;
  readonly waterMl?: NumericStatistics;
  readonly coffeeG?: NumericStatistics;
  readonly temperatureC?: NumericStatistics;
  readonly espressosBrewed?: NumericStatistics;
}

export interface AggregateResponse {
  readonly buckets: readonly TelemetryBucket[];
}

export type OnboardStatus = "pending" | "claimed";

export interface OnboardRow {
  readonly deviceId: string;
  readonly status: OnboardStatus;
  readonly createdAt: string;
  readonly claimedAt: string | null;
}

export interface OnboardListResponse {
  readonly items: readonly OnboardRow[];
}

/** Provisioned device returned by the admin device list. */
export interface DeviceSummary {
  readonly deviceId: string;
  readonly thingTypeName?: string | null;
}

export interface DevicesResult {
  readonly items: readonly DeviceSummary[];
}

/** Desired-state fields accepted by the backend shadow API. */
export interface DesiredInput {
  readonly power?: "on" | "off";
  readonly waterMl?: number;
  readonly coffeeG?: number;
  readonly brew?: true;
}

/** Classic-shadow view returned by the backend. */
export interface ShadowView {
  readonly desired: Readonly<Record<string, unknown>> | null;
  readonly reported: Readonly<Record<string, unknown>> | null;
  readonly version: number | null;
  readonly timestamp: number | null;
}

export interface ApiError {
  readonly status: number;
  readonly message: string;
}

export const NETWORK_ERROR_MESSAGE =
  "Backend non raggiungibile. Verificare che il servizio sia avviato.";
export const REQUEST_TIMEOUT_MESSAGE = "Tempo scaduto (10 s).";
export const TELEMETRY_LIMIT = 100;

const REQUEST_TIMEOUT_MS = 10_000;

export type ApiResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: ApiError };

function messageFromBody(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || !("message" in body)) {
    return undefined;
  }
  const message = (body as { readonly message?: unknown }).message;
  if (typeof message === "string" && message.length > 0) {
    return message;
  }
  if (Array.isArray(message)) {
    const parts = message.filter((part): part is string => typeof part === "string");
    if (parts.length > 0) {
      return parts.join("; ");
    }
  }
  return undefined;
}

interface RequestOptions {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: unknown;
}

async function request<T>(
  path: string,
  options: RequestOptions = {},
): Promise<ApiResult<T>> {
  const controller = new AbortController();
  const timeout = setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...options.headers,
    };
    const sendsBody = options.body !== undefined;
    if (sendsBody) {
      headers["Content-Type"] = "application/json";
    }

    const response = await fetch(path, {
      method: options.method ?? "GET",
      headers,
      signal: controller.signal,
      ...(sendsBody ? { body: JSON.stringify(options.body) } : {}),
    });

    if (response.status === 204) {
      return { ok: true, data: undefined as T };
    }

    const body: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      return {
        ok: false,
        error: {
          status: response.status,
          message:
            messageFromBody(body) ??
            (response.statusText || `Errore HTTP ${response.status}.`),
        },
      };
    }
    return { ok: true, data: body as T };
  } catch {
    return {
      ok: false,
      error: {
        status: 0,
        message: controller.signal.aborted
          ? REQUEST_TIMEOUT_MESSAGE
          : NETWORK_ERROR_MESSAGE,
      },
    };
  } finally {
    clearTimeout(timeout);
  }
}

function devicePath(deviceId: string): string {
  return `/api/devices/${encodeURIComponent(deviceId)}`;
}

export function getHealth(): Promise<ApiResult<HealthResponse>> {
  return request<HealthResponse>("/api/health");
}

export function getLatest(deviceId: string): Promise<ApiResult<TelemetryItem>> {
  return request<TelemetryItem>(`${devicePath(deviceId)}/latest`);
}

export function getTelemetry(
  deviceId: string,
  from: string,
  to: string,
): Promise<ApiResult<TelemetryResponse>> {
  const query = new URLSearchParams({
    from,
    to,
    limit: String(TELEMETRY_LIMIT),
  });
  return request<TelemetryResponse>(`${devicePath(deviceId)}/telemetry?${query}`);
}

export function getAggregate(
  deviceId: string,
  from: string,
  to: string,
  bucket: number,
): Promise<ApiResult<AggregateResponse>> {
  const query = new URLSearchParams({ from, to, bucket: String(bucket) });
  return request<AggregateResponse>(
    `${devicePath(deviceId)}/telemetry/aggregate?${query}`,
  );
}

const ONBOARD_DEVICE_ID_PATTERN = /^[a-zA-Z0-9:_-]{1,128}$/;

export function isValidDeviceId(deviceId: string): boolean {
  return ONBOARD_DEVICE_ID_PATTERN.test(deviceId);
}

function adminHeaders(adminKey: string): Record<string, string> {
  return { "X-Admin-Key": adminKey };
}

export function getOnboardList(
  adminKey: string,
): Promise<ApiResult<OnboardListResponse>> {
  return request<OnboardListResponse>("/api/onboard-list", {
    headers: adminHeaders(adminKey),
  });
}

export function getDevices(
  adminKey: string,
): Promise<ApiResult<DevicesResult>> {
  return request<DevicesResult>("/api/devices", {
    headers: adminHeaders(adminKey),
  });
}

export function addOnboardDevice(
  adminKey: string,
  deviceId: string,
): Promise<ApiResult<OnboardRow>> {
  return request<OnboardRow>("/api/onboard-list", {
    method: "POST",
    headers: adminHeaders(adminKey),
    body: { deviceId },
  });
}

export function deleteOnboardDevice(
  adminKey: string,
  deviceId: string,
): Promise<ApiResult<undefined>> {
  return request<undefined>(
    `/api/onboard-list/${encodeURIComponent(deviceId)}`,
    { method: "DELETE", headers: adminHeaders(adminKey) },
  );
}

export function getShadow(
  adminKey: string,
  deviceId: string,
): Promise<ApiResult<ShadowView>> {
  return request<ShadowView>(`${devicePath(deviceId)}/shadow`, {
    headers: adminHeaders(adminKey),
  });
}

export function setDesiredState(
  adminKey: string,
  deviceId: string,
  desired: DesiredInput,
): Promise<ApiResult<ShadowView>> {
  return request<ShadowView>(`${devicePath(deviceId)}/shadow/desired`, {
    method: "PUT",
    headers: adminHeaders(adminKey),
    body: desired,
  });
}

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

export interface ApiError {
  readonly status: number;
  readonly message: string;
}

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

async function request<T>(path: string): Promise<ApiResult<T>> {
  try {
    const response = await fetch(path, {
      headers: { Accept: "application/json" },
    });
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
  } catch (error: unknown) {
    return {
      ok: false,
      error: {
        status: 0,
        message:
          error instanceof Error
            ? error.message
            : "Impossibile contattare il backend.",
      },
    };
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
  const query = new URLSearchParams({ from, to, limit: "100" });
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

import {useSession, type Session} from "./composables/useSession";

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

/** Warning reason codes computed on the device from its lifecycle counters. */
export type MaintenanceWarning = "descale_due" | "boiler_service_due";

export interface MaintenanceCounters {
  readonly espressosBrewed: number;
  readonly boilerOnMs: number;
  readonly waterPumpedMlTotal: number;
  readonly brewsSinceDescale: number;
}

/** Maintenance view of a machine, read from its latest telemetry. */
export interface MaintenanceStatus {
  readonly deviceId: string;
  readonly asOf: string;
  readonly counters: MaintenanceCounters;
  readonly warnings: readonly MaintenanceWarning[];
}

export type OnboardStatus = "pending" | "claimed";

export interface OnboardRow {
  readonly deviceId: string;
  readonly status: OnboardStatus;
  readonly owner: string | null;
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
  readonly descale?: true;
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

const INVALID_RESPONSE_MESSAGE =
  "Risposta del backend di autenticazione non valida.";
const AUTH_PATH_PREFIX = "/api/auth/";
const AUTH_PATHS = {
  login: `${AUTH_PATH_PREFIX}login`,
  refresh: `${AUTH_PATH_PREFIX}refresh`,
  newPassword: `${AUTH_PATH_PREFIX}new-password`,
  register: `${AUTH_PATH_PREFIX}register`,
} as const;
const HEALTH_PATH = "/api/health";
const DEVICES_PATH = "/api/devices";
const ONBOARD_LIST_PATH = "/api/onboard-list";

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

const { session, setSession, clearSession } = useSession();

/** Authorization header from the in-memory session; empty when logged out. */
function authHeaders(): Record<string, string> {
  const current = session.value;
  if (current === null) {
    return {};
  }
  return { Authorization: `Bearer ${current.tokens.idToken}` };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readString(
  record: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * Parses a `{user, tokens}` login/refresh body. `fallbackRefreshToken`
 * covers refresh responses that omit a new refresh token.
 */
function parseSessionBody(
  body: unknown,
  fallbackRefreshToken?: string,
): Session | null {
  if (!isRecord(body)) {
    return null;
  }
  const userField = body["user"];
  const tokensField = body["tokens"];
  if (!isRecord(userField) || !isRecord(tokensField)) {
    return null;
  }
  const email = readString(userField, "email");
  const groupsRaw = userField["groups"];
  if (email === undefined || !Array.isArray(groupsRaw)) {
    return null;
  }
  const groups: string[] = [];
  for (const group of groupsRaw) {
    if (typeof group !== "string") {
      return null;
    }
    groups.push(group);
  }
  const idToken = readString(tokensField, "idToken");
  const accessToken = readString(tokensField, "accessToken");
  const refreshToken =
    readString(tokensField, "refreshToken") ?? fallbackRefreshToken;
  if (idToken === undefined || accessToken === undefined || refreshToken === undefined) {
    return null;
  }
  return {
    user: { email, groups },
    tokens: { idToken, accessToken, refreshToken },
  };
}

let refreshInFlight: Promise<boolean> | null = null;

/** Single-flight refresh: parallel 401s share one POST /auth/refresh. */
function tryRefreshSession(): Promise<boolean> {
  if (refreshInFlight === null) {
    refreshInFlight = refreshSession().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

async function refreshSession(): Promise<boolean> {
  const current = session.value;
  if (current === null) {
    return false;
  }
  const result = await performRequest<unknown>(
    AUTH_PATHS.refresh,
    { method: "POST", body: { refreshToken: current.tokens.refreshToken } },
    false,
  );
  const parsed =
    result.ok
      ? parseSessionBody(result.data, current.tokens.refreshToken)
      : null;
  if (parsed === null) {
    await expireSession();
    return false;
  }
  setSession(parsed);
  return true;
}

async function expireSession(): Promise<void> {
  clearSession();
  const routerModule = await import("./router");
  if (routerModule.router.currentRoute.value.name !== "login") {
    await routerModule.router.push("/login");
  }
}

async function request<T>(
  path: string,
  options: RequestOptions = {},
): Promise<ApiResult<T>> {
  return performRequest<T>(path, options, true);
}

function authorizedRequest<T>(
  path: string,
  options: RequestOptions = {},
): Promise<ApiResult<T>> {
  return request<T>(path, {
    ...options,
    headers: { ...authHeaders(), ...options.headers },
  });
}

async function performRequest<T>(
  path: string,
  options: RequestOptions,
  allowRefreshRetry: boolean,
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
      if (
        response.status === 401 &&
        allowRefreshRetry &&
        !path.startsWith(AUTH_PATH_PREFIX)
      ) {
        const retryHeaders = await refreshedHeaders(options.headers);
        if (retryHeaders !== null) {
          return performRequest<T>(
            path,
            { ...options, headers: retryHeaders },
            false,
          );
        }
      }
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

/** Refreshes the session once; returns fresh headers or null on failure. */
async function refreshedHeaders(
  headers: Readonly<Record<string, string>> | undefined,
): Promise<Record<string, string> | null> {
  if (headers === undefined || !("Authorization" in headers)) {
    return null;
  }
  const refreshed = await tryRefreshSession();
  if (!refreshed) {
    return null;
  }
  return { ...headers, ...authHeaders() };
}

export interface NewPasswordChallenge {
  readonly email: string;
  readonly session: string;
}

export type LoginOutcome =
  | { readonly kind: "authenticated"; readonly session: Session }
  | { readonly kind: "new-password-required"; readonly challenge: NewPasswordChallenge }
  | { readonly kind: "error"; readonly error: ApiError };

function invalidLoginOutcome(): LoginOutcome {
  return { kind: "error", error: { status: 0, message: INVALID_RESPONSE_MESSAGE } };
}

export async function login(
  email: string,
  password: string,
): Promise<LoginOutcome> {
  const result = await request<unknown>(AUTH_PATHS.login, {
    method: "POST",
    body: { email, password },
  });
  if (!result.ok) {
    return { kind: "error", error: result.error };
  }
  const body = result.data;
  if (isRecord(body) && body["challenge"] === "NEW_PASSWORD_REQUIRED") {
    const challengeEmail = readString(body, "email");
    const challengeSession = readString(body, "session");
    if (challengeEmail === undefined || challengeSession === undefined) {
      return invalidLoginOutcome();
    }
    return {
      kind: "new-password-required",
      challenge: { email: challengeEmail, session: challengeSession },
    };
  }
  const parsed = parseSessionBody(body);
  if (parsed === null) {
    return invalidLoginOutcome();
  }
  return { kind: "authenticated", session: parsed };
}

export async function completeNewPassword(
  email: string,
  challengeSession: string,
  newPassword: string,
): Promise<ApiResult<Session>> {
  const result = await request<unknown>(AUTH_PATHS.newPassword, {
    method: "POST",
    body: { email, session: challengeSession, newPassword },
  });
  if (!result.ok) {
    return { ok: false, error: result.error };
  }
  const parsed = parseSessionBody(result.data);
  if (parsed === null) {
    return { ok: false, error: { status: 0, message: INVALID_RESPONSE_MESSAGE } };
  }
  return { ok: true, data: parsed };
}

export interface RegisterResult {
  readonly email: string;
}

export function register(
  email: string,
  password: string,
): Promise<ApiResult<RegisterResult>> {
  return request<RegisterResult>(AUTH_PATHS.register, {
    method: "POST",
    body: { email, password },
  });
}

function devicePath(deviceId: string): string {
  return `${DEVICES_PATH}/${encodeURIComponent(deviceId)}`;
}

function onboardDevicePath(deviceId: string): string {
  return `${ONBOARD_LIST_PATH}/${encodeURIComponent(deviceId)}`;
}

export function getHealth(): Promise<ApiResult<HealthResponse>> {
  return request<HealthResponse>(HEALTH_PATH);
}

export function getLatest(deviceId: string): Promise<ApiResult<TelemetryItem>> {
  return authorizedRequest<TelemetryItem>(`${devicePath(deviceId)}/latest`);
}

export function getAggregate(
  deviceId: string,
  from: string,
  to: string,
  bucket: number,
): Promise<ApiResult<AggregateResponse>> {
  const query = new URLSearchParams({ from, to, bucket: String(bucket) });
  return authorizedRequest<AggregateResponse>(
    `${devicePath(deviceId)}/telemetry/aggregate?${query}`,
  );
}

/** Long-window aggregation on the S3 archive via Athena, beyond the TTL. */
export function getArchiveAggregate(
  deviceId: string,
  from: string,
  to: string,
  bucket: number,
): Promise<ApiResult<AggregateResponse>> {
  const query = new URLSearchParams({ from, to, bucket: String(bucket) });
  return authorizedRequest<AggregateResponse>(
    `${devicePath(deviceId)}/telemetry/archive?${query}`,
  );
}

export function getMaintenance(
  deviceId: string,
): Promise<ApiResult<MaintenanceStatus>> {
  return authorizedRequest<MaintenanceStatus>(
    `${devicePath(deviceId)}/maintenance`,
  );
}

const ONBOARD_DEVICE_ID_PATTERN = /^[a-zA-Z0-9:_-]{1,128}$/;

export function isValidDeviceId(deviceId: string): boolean {
  return ONBOARD_DEVICE_ID_PATTERN.test(deviceId);
}

/** The backend returns the rows array; the UI keeps the `{items}` view model. */
export async function getOnboardList(): Promise<ApiResult<OnboardListResponse>> {
  const result = await authorizedRequest<readonly OnboardRow[]>(ONBOARD_LIST_PATH);
  if (!result.ok) {
    return result;
  }
  return {ok: true, data: {items: result.data}};
}

export function getDevices(): Promise<ApiResult<DevicesResult>> {
  return authorizedRequest<DevicesResult>(DEVICES_PATH);
}

export function addOnboardDevice(
  deviceId: string,
): Promise<ApiResult<OnboardRow>> {
  return authorizedRequest<OnboardRow>(ONBOARD_LIST_PATH, {
    method: "POST",
    body: { deviceId },
  });
}

export function deleteOnboardDevice(
  deviceId: string,
): Promise<ApiResult<undefined>> {
  return authorizedRequest<undefined>(onboardDevicePath(deviceId), {
    method: "DELETE",
  });
}

export function getShadow(deviceId: string): Promise<ApiResult<ShadowView>> {
  return authorizedRequest<ShadowView>(`${devicePath(deviceId)}/shadow`);
}

export function setDesiredState(
  deviceId: string,
  desired: DesiredInput,
): Promise<ApiResult<ShadowView>> {
  return authorizedRequest<ShadowView>(`${devicePath(deviceId)}/shadow/desired`, {
    method: "PUT",
    body: desired,
  });
}

export interface ClaimResult {
  readonly deviceId: string;
  readonly status: string;
  readonly owner: string | null;
}

export function claimDevice(
  deviceId: string,
): Promise<ApiResult<ClaimResult>> {
  return authorizedRequest<ClaimResult>(`${devicePath(deviceId)}/claim`, {
    method: "POST",
  });
}

export function releaseDevice(
  deviceId: string,
): Promise<ApiResult<OnboardRow>> {
  return authorizedRequest<OnboardRow>(`${devicePath(deviceId)}/release`, {
    method: "POST",
  });
}

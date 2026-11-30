import { CurrentUser, DashboardSummary, HealthResponse, RoleKey, TeamResponse, VoiceDiagnostics } from "./types";

// In production the Next.js server proxies /api/backend/* to the backend,
// so the browser always uses the same origin — no cross-site cookie issues.
// In local dev, next.config.mjs reads BACKEND_URL from .env.local and
// rewrites the same /api/backend/* path to http://localhost:8000.
const API_BASE = "/api/backend";

function makeIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function apiHeaders(_role?: RoleKey, extra: Record<string, string> = {}): Record<string, string> {
  return { ...extra };
}

async function parseResponse<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = typeof data?.detail === "string" ? data.detail : `Request failed (${res.status})`;
    const err = new Error(msg) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return data as T;
}
async function apiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, { ...init, credentials: "include" });
}

export async function registerOwner(payload: {
  name: string;
  email: string;
  password: string;
  restaurant_name: string;
}) {
  const res = await apiFetch(`${API_BASE}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseResponse<{ ok: boolean; restaurant_id: string; restaurant_name: string; role: "owner" }>(res);
}

export async function login(email: string, password: string) {
  const res = await apiFetch(`${API_BASE}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  return parseResponse<{ ok: boolean }>(res);
}

export async function startPublicDemo() {
  const res = await apiFetch(`${API_BASE}/demo/login`, { method: "POST" });
  return parseResponse<{ ok: boolean; restaurant_name?: string }>(res);
}

export async function switchDemoRole(role_key: RoleKey) {
  const res = await apiFetch(`${API_BASE}/demo/switch-role`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ role_key }),
  });
  return parseResponse<{ ok: boolean; role: RoleKey }>(res);
}

export async function resetDemoWorkspace() {
  const res = await apiFetch(`${API_BASE}/demo/reset`, { method: "POST" });
  return parseResponse<{ ok: boolean }>(res);
}

export async function activateInvite(payload: {
  email: string;
  invite_code: string;
  password: string;
  preferred_language: "en" | "hi" | "te";
}) {
  const res = await apiFetch(`${API_BASE}/auth/activate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseResponse<{ ok: boolean; restaurant_id: string; role: RoleKey }>(res);
}

export async function logout() {
  const res = await apiFetch(`${API_BASE}/auth/logout`, { method: "POST" });
  return parseResponse<{ ok: boolean }>(res);
}

export async function fetchHealth(): Promise<HealthResponse> {
    const res = await apiFetch(`${API_BASE}/health`, { cache: "no-store" });
  return parseResponse<HealthResponse>(res);
}

export async function fetchDashboardSummary(role: RoleKey): Promise<DashboardSummary> {
    const res = await apiFetch(`${API_BASE}/dashboard/summary`, {
    headers: apiHeaders(role),
    cache: "no-store",
  });
  return parseResponse<DashboardSummary>(res);
}

export async function fetchCurrentUser(): Promise<CurrentUser> {
    const res = await apiFetch(`${API_BASE}/auth/me`, { headers: apiHeaders(), cache: "no-store" });
  return parseResponse<CurrentUser>(res);
}

export async function fetchTeam(role: RoleKey): Promise<TeamResponse> {
    const res = await apiFetch(`${API_BASE}/team`, { headers: apiHeaders(role), cache: "no-store" });
  return parseResponse<TeamResponse>(res);
}

export async function createTeamInvite(invite: { name: string; email: string; role_key: RoleKey }) {
    const res = await apiFetch(`${API_BASE}/team/invites`, {
    method: "POST",
    headers: apiHeaders(undefined, { "Content-Type": "application/json" }),
    body: JSON.stringify(invite),
  });
  return parseResponse<{
    id: string;
    role: RoleKey;
    email: string;
    delivery_method: "code";
    join_code: string;
    email_delivery_error: null;
    expires_at: string;
  }>(res);
}

export async function postConsent(role: RoleKey, consentVersion = "v1") {
    const res = await apiFetch(`${API_BASE}/consent`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...apiHeaders(role),
      "Idempotency-Key": makeIdempotencyKey(),
    },
    body: JSON.stringify({ consent_version: consentVersion }),
  });
  return parseResponse<{ ok: boolean; consent_version: string; consent_accepted_at: string }>(res);
}

export async function postTransmission(params: {
  role: RoleKey;
  channelId: string;
  audioBlob: Blob;
  filename: string;
  simulatedTranscript?: string;
  browserTranscript?: string;
  speechLanguage?: "en" | "hi" | "te";
}) {
  const fd = new FormData();
  fd.append("channel_id", params.channelId);
  fd.append("audio", params.audioBlob, params.filename);
  if (params.simulatedTranscript && params.simulatedTranscript.trim()) {
    fd.append("simulated_transcript", params.simulatedTranscript.trim());
  }
  if (params.browserTranscript && params.browserTranscript.trim()) {
    fd.append("browser_transcript", params.browserTranscript.trim());
  }
  if (params.speechLanguage) {
    fd.append("language", params.speechLanguage);
  }

    const res = await apiFetch(`${API_BASE}/transmissions`, {
    method: "POST",
    headers: {
      ...apiHeaders(params.role),
      "Idempotency-Key": makeIdempotencyKey(),
    },
    body: fd,
  });
  return parseResponse<{
    transmission: Record<string, unknown>;
    translations: { target_language: string; text: string; model: string }[];
    action: Record<string, unknown> | null;
    diagnostics: VoiceDiagnostics;
    provider_status: string;
  }>(res);
}

export async function postActionDecision(role: RoleKey, actionId: string, decision: "approve" | "reject" | "undo") {
    const res = await apiFetch(`${API_BASE}/actions/${actionId}/${decision}`, {
    method: "POST",
    headers: {
      ...apiHeaders(role),
      "Idempotency-Key": makeIdempotencyKey(),
    },
  });
  return parseResponse<{ ok: boolean }>(res);
}

export async function postMarkOrderPaid(role: RoleKey, orderId: string, method: "cash" | "upi" = "cash") {
    const res = await apiFetch(`${API_BASE}/orders/${orderId}/mark-paid`, {
    method: "POST",
    headers: {
      ...apiHeaders(role, { "Content-Type": "application/json" }),
      "Idempotency-Key": makeIdempotencyKey(),
    },
    body: JSON.stringify({ method }),
  });
  return parseResponse<{
    ok: boolean;
    order_id: string;
    status: string;
    already_paid?: boolean;
    payment_id?: string | null;
    payment_method?: "cash" | "upi";
    paid_at?: string | null;
    today_sales_total: string;
    today_paid_orders_count?: number;
    weekly_sales_total?: string;
  }>(res);
}

export async function deleteTransmission(role: RoleKey, transmissionId: string) {
    const res = await apiFetch(`${API_BASE}/transmissions/${transmissionId}`, {
    method: "DELETE",
    headers: {
      ...apiHeaders(role),
      "Idempotency-Key": makeIdempotencyKey(),
    },
  });
  return parseResponse<{ ok: boolean; deleted_id: string }>(res);
}

export async function postOrderStatus(role: RoleKey, orderId: string, status: "preparing" | "ready" | "served") {
    const res = await apiFetch(`${API_BASE}/orders/${orderId}/status`, {
    method: "POST",
    headers: { ...apiHeaders(role, { "Content-Type": "application/json" }), "Idempotency-Key": makeIdempotencyKey() },
    body: JSON.stringify({ status }),
  });
  return parseResponse<{ ok: boolean }>(res);
}

export async function putInventory(role: RoleKey, productId: string, stockQty: number, lowThreshold?: number) {
    const res = await apiFetch(`${API_BASE}/inventory/${productId}`, {
    method: "PUT",
    headers: apiHeaders(role, { "Content-Type": "application/json" }),
    body: JSON.stringify({ stock_qty: stockQty, low_threshold: lowThreshold }),
  });
  return parseResponse<{ ok: boolean }>(res);
}

export async function putRecipe(role: RoleKey, productId: string, ingredients: { ingredient_product_id: string; quantity_per_item: number }[]) {
  const res = await apiFetch(`${API_BASE}/menu/${productId}/recipe`, {
    method: "PUT",
    headers: apiHeaders(role, { "Content-Type": "application/json" }),
    body: JSON.stringify({ ingredients }),
  });
  return parseResponse<{ ok: boolean; ingredient_count: number }>(res);
}

/**
 * Request a LiveKit room token so the client can join the real-time audio channel.
 * Returns null (instead of throwing) when LiveKit is not configured on the backend,
 * allowing the UI to degrade gracefully to PTT-clip-upload mode.
 */
export async function fetchLiveKitToken(
  role: RoleKey,
  channelId: string,
): Promise<{ url: string; room_name: string; token: string } | null> {
  try {
    const res = await apiFetch(`${API_BASE}/livekit/token`, {
      method: "POST",
      headers: apiHeaders(role, { "Content-Type": "application/json" }),
      body: JSON.stringify({ channel_id: channelId }),
    });
    if (res.status === 503) return null; // LiveKit not configured
    const data = await parseResponse<{
      ok: boolean;
      url: string;
      room_name: string;
      token: string;
      status?: string;
    }>(res);
    if (!data.ok || !data.token) return null;
    return { url: data.url, room_name: data.room_name, token: data.token };
  } catch {
    return null;
  }
}
import { DashboardSummary, HealthResponse, RoleKey } from "./types";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000";

function makeIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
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

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch(`${API_BASE}/health`, { cache: "no-store" });
  return parseResponse<HealthResponse>(res);
}

export async function fetchDashboardSummary(role: RoleKey): Promise<DashboardSummary> {
  const res = await fetch(`${API_BASE}/dashboard/summary`, {
    headers: { "X-Demo-Role": role },
    cache: "no-store",
  });
  return parseResponse<DashboardSummary>(res);
}

export async function postConsent(role: RoleKey, consentVersion = "v1") {
  const res = await fetch(`${API_BASE}/consent`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Demo-Role": role,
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
}) {
  const fd = new FormData();
  fd.append("channel_id", params.channelId);
  fd.append("audio", params.audioBlob, params.filename);
  if (params.simulatedTranscript && params.simulatedTranscript.trim()) {
    fd.append("simulated_transcript", params.simulatedTranscript.trim());
  }

  const res = await fetch(`${API_BASE}/transmissions`, {
    method: "POST",
    headers: {
      "X-Demo-Role": params.role,
      "Idempotency-Key": makeIdempotencyKey(),
    },
    body: fd,
  });
  return parseResponse<{
    transmission: Record<string, unknown>;
    translations: { target_language: string; text: string; model: string }[];
    action: Record<string, unknown> | null;
    provider_status: string;
  }>(res);
}

export async function postActionDecision(role: RoleKey, actionId: string, decision: "approve" | "reject" | "undo") {
  const res = await fetch(`${API_BASE}/actions/${actionId}/${decision}`, {
    method: "POST",
    headers: {
      "X-Demo-Role": role,
      "Idempotency-Key": makeIdempotencyKey(),
    },
  });
  return parseResponse<{ ok: boolean }>(res);
}

export async function postMarkOrderPaid(role: RoleKey, orderId: string) {
  const res = await fetch(`${API_BASE}/orders/${orderId}/mark-paid`, {
    method: "POST",
    headers: {
      "X-Demo-Role": role,
      "Idempotency-Key": makeIdempotencyKey(),
    },
  });
  return parseResponse<{ ok: boolean; order_id: string; status: string; today_sales_total: string }>(res);
}

export async function deleteTransmission(role: RoleKey, transmissionId: string) {
  const res = await fetch(`${API_BASE}/transmissions/${transmissionId}`, {
    method: "DELETE",
    headers: {
      "X-Demo-Role": role,
      "Idempotency-Key": makeIdempotencyKey(),
    },
  });
  return parseResponse<{ ok: boolean; deleted_id: string }>(res);
}
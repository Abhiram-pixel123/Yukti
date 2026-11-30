"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  createTeamInvite,
  deleteTransmission,
  fetchCurrentUser,
  fetchDashboardSummary,
  fetchHealth,
  fetchTeam,
  logout,
  postActionDecision,
  postOrderStatus,
  postConsent,
  postMarkOrderPaid,
  postTransmission,
  resetDemoWorkspace,
  startPublicDemo,
  switchDemoRole,
  putInventory,
  putRecipe,
} from "@/lib/api";
import { ActionRecord, CurrentUser, DashboardSummary, LangCode, RoleKey, TeamInvitation, TeamLiveActivity, TeamMember, VoiceDiagnostics } from "@/lib/types";
import { AuthPanel } from "@/components/AuthPanel";
import { PaymentPanel } from "@/components/PaymentPanel";
import { VoiceCommandPanel } from "@/components/VoiceCommandPanel";
import { encodePcmWav, isVoiceActivityBlock, measurePcmPeak } from "@/lib/audio";
import { formatLocalizedDate, makeUiMessage, renderUiMessage, useI18n, type TranslationKey, type UiMessage } from "@/lib/i18n";

const CHANNELS = [
  { id: "33333333-3333-3333-3333-333333333301", name: "Counter ↔ Kitchen" },
  { id: "33333333-3333-3333-3333-333333333302", name: "Managers & Stock" },
];

const VOICE_PRESETS: { tag: TranslationKey; utterance: string }[] = [
  { tag: "Hindi-Mix Order", utterance: "Table four ki do biryani" },
  { tag: "Telugu + Note", utterance: "Table 2 ki moodu biryani, less spicy" },
  { tag: "Kitchen Ready", utterance: "Table four ready" },
  { tag: "Stock & Purchase", utterance: "Paneer sirf do kilo bacha hai, kal paanch kilo chahiye" },
  { tag: "Telugu-Mix Order", utterance: "Table 2 ki moodu chai" },
];

const LIVE_DEMO_TRANSLATIONS: Record<string, Record<LangCode, string>> = {
  "table four ki do biryani": {
    en: "Two Chicken Biryanis for Table 4",
    hi: "टेबल 4 के लिए दो चिकन बिरयानी",
    te: "టేబుల్ 4 కోసం రెండు చికెన్ బిర్యానీలు",
  },
  "table 2 ki moodu biryani less spicy": {
    en: "Three Chicken Biryanis for Table 2 (Less spicy)",
    hi: "टेबल 2 के लिए तीन चिकन बिरयानी (कम मसालेदार)",
    te: "టేబుల్ 2 కోసం మూడు చికెన్ బిర్యానీలు (కారం తక్కువ)",
  },
  "table four ready": {
    en: "Order for Table 4 is ready",
    hi: "टेबल 4 का ऑर्डर तैयार है",
    te: "టేబుల్ 4 ఆర్డర్ సిద్ధంగా ఉంది",
  },
  "paneer sirf do kilo bacha hai kal paanch kilo chahiye": {
    en: "Only 2 kg Paneer left; need 5 kg tomorrow",
    hi: "पनीर सिर्फ 2 किलो बचा है, कल 5 किलो चाहिए",
    te: "పనీర్ 2 కిలోలు మాత్రమే మిగిలి ఉంది, రేపు 5 కిలోలు కావాలి",
  },
  "table 2 ki moodu chai": {
    en: "Three Masala Chais for Table 2",
    hi: "टेबल 2 के लिए तीन मसाला चाय",
    te: "టేబుల్ 2 కోసం మూడు మసాలా చాయ్‌లు",
  },
};

function getImmediateCaptions(transcript: string) {
  const normalized = transcript
    .toLowerCase()
    .replace(/[.,!?]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const demo = LIVE_DEMO_TRANSLATIONS[normalized];
  return (["en", "hi", "te"] as LangCode[]).map((target_language) => ({
    target_language,
    text:
      demo?.[target_language] ||
      (target_language === "en"
        ? transcript.charAt(0).toUpperCase() + transcript.slice(1)
        : target_language === "hi"
          ? `लाइव कैप्शन: ${transcript}`
          : `లైవ్ క్యాప్షన్: ${transcript}`),
    model: demo ? "local_demo_caption" : "live_interim",
  }));
}

function createSilentWavBlob(): Blob {
  const buffer = new ArrayBuffer(44);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, 0, true);
  return new Blob([buffer], { type: "audio/wav" });
}

function formatActionSummary(action: ActionRecord, t: (key: TranslationKey, values?: Record<string, string | number>) => string): { title: string; subtitle: string } {
  const p = action.payload || {};
  if (action.type === "create_order") {
    const note = p.special_instructions ? t(" · Note: {note}", { note: String(p.special_instructions) }) : "";
    return {
      title: t("New Order · {table}", { table: String(p.table_label || "Table") }),
      subtitle: t("{quantity} × {item} · Total ₹{total}{note}", {
        quantity: String(p.quantity || "1"),
        item: String(p.product_name || "Item"),
        total: String(p.total_amount || "0.00"),
        note,
      }),
    };
  }
  if (action.type === "update_order_status") {
    return {
      title: t("Order Updated · {table}", { table: String(p.table_label || "Table") }),
      subtitle: t("Marked as {status}", { status: t((String(p.target_status || "ready").toLowerCase() === "preparing" ? "Preparing" : String(p.target_status || "ready").toLowerCase() === "served" ? "Served" : "Ready")) }),
    };
  }
  if (action.type === "create_purchase_request") {
    return {
      title: t("Purchase Request · {item}", { item: String(p.product_name || "Stock") }),
      subtitle: t("Requesting {quantity} {unit}{neededBy}", {
        quantity: String(p.quantity || ""),
        unit: String(p.unit || ""),
        neededBy: p.needed_by ? t(" · Needed {date}", { date: String(p.needed_by) }) : "",
      }),
    };
  }
  if (action.type === "stock_alert") {
    return {
      title: t("Low Stock Alert · {item}", { item: String(p.product_name || "Item") }),
      subtitle: t("Reported remaining: {quantity} {unit}", { quantity: String(p.quantity || "Low"), unit: String(p.unit || "") }),
    };
  }
  return {
    title: t("Clarification Needed"),
    subtitle: String(p.clarification_question || t("Please repeat with exact item, quantity, and table.")),
  };
}

export default function YuktiWorkspace() {
  const [session, setSession] = useState<
    | { status: "checking" }
    | { status: "sign-in" }
    | { status: "error"; message: string }
    | { status: "authenticated"; user: CurrentUser }
  >({ status: "checking" });
  const { t } = useI18n();

  useEffect(() => {
    let active = true;
    fetchCurrentUser()
      .then((user) => {
        if (active) setSession({ status: "authenticated", user });
      })
      .catch((error: unknown) => {
        if (!active) return;
        const status = (error as Error & { status?: number }).status;
        if (status === 403) {
          setSession({ status: "sign-in" });
        } else if (status === 401) {
          setSession({ status: "sign-in" });
        } else {
          setSession({ status: "error", message: error instanceof Error ? error.message : "Unable to verify your account" });
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const completeAuthentication = async () => {
    const user = await fetchCurrentUser();
    setSession({ status: "authenticated", user });
  };

  if (session.status === "checking") {
    return <main className="flex min-h-screen items-center justify-center bg-[#f3f8f8] text-sm font-semibold text-teal-900">{t("Loading your workspace…")}</main>;
  }
  if (session.status === "error") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f3f8f8] px-4 text-slate-900">
        <section className="max-w-md rounded-2xl border border-rose-200 bg-white p-6 shadow-sm">
          <p className="font-semibold">{t("Unable to verify your account")}</p>
          <p className="mt-2 text-sm text-slate-600">{session.message}</p>
          <button onClick={() => window.location.reload()} className="mt-4 rounded-lg bg-teal-700 px-4 py-2 text-sm font-bold text-white">{t("Try again")}</button>
        </section>
      </main>
    );
  }
  if (session.status !== "authenticated") {
    return (
      <AuthPanel
        onAuthenticated={completeAuthentication}
        onDemoLogin={async () => {
          await startPublicDemo();
          await completeAuthentication();
        }}
      />
    );
  }

  return (
    <YuktiDashboard
      user={session.user}
      onUserUpdated={(user) => setSession({ status: "authenticated", user })}
      onLogout={() => {
        void logout()
          .then(async () => {
            if (session.user.is_demo) {
              try {
                setSession({ status: "authenticated", user: await fetchCurrentUser() });
              } catch {
                setSession({ status: "sign-in" });
              }
            } else {
              setSession({ status: "sign-in" });
            }
          })
          .catch((error: unknown) => setSession({
            status: "error",
            message: error instanceof Error ? error.message : "Could not end the session",
          }));
      }}
    />
  );
}

const ROLE_DASHBOARD_CARDS: { role: RoleKey; description: TranslationKey }[] = [
  { role: "owner", description: "Business overview" },
  { role: "manager", description: "Operations, sales and approvals" },
  { role: "waiter", description: "Customer orders and order tracking" },
  { role: "kitchen", description: "Incoming orders and kitchen queue" },
];

function RoleDashboardSelector({
  selectedRole,
  canPreview,
  isDemo = false,
  onSelect,
}: {
  selectedRole: RoleKey;
  canPreview: boolean;
  isDemo?: boolean;
  onSelect: (role: RoleKey) => void;
}) {
  const { t } = useI18n();
  const roleLabels: Record<RoleKey, TranslationKey> = {
    owner: "Owner",
    manager: "Manager",
    waiter: "Waiter",
    kitchen: "Kitchen",
  };
  const heading: TranslationKey = isDemo ? "Demo Workspace Roles" : "Role Dashboard Selector";
  const descriptionText: TranslationKey = isDemo
    ? "Switch demo identities; changes stay in this demo workspace."
    : "Staff-role previews are read-only.";

  return (
    <section aria-label={t(heading)} className="rounded-2xl border border-teal-100 bg-white p-4 shadow-sm">
      <div className="mb-3">
        <h2 className="text-sm font-bold text-slate-900">{t(heading)}</h2>
        <p className="mt-1 text-xs text-slate-500">{t(descriptionText)}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {ROLE_DASHBOARD_CARDS.map(({ role, description }) => {
          const selected = selectedRole === role;
          return (
            <button
              key={role}
              type="button"
              aria-pressed={selected}
              disabled={role !== "owner" && !canPreview}
              onClick={() => onSelect(role)}
              className={`min-h-28 rounded-xl border p-4 text-left transition focus:outline-none focus:ring-2 focus:ring-teal-500 disabled:cursor-not-allowed disabled:opacity-50 ${
                selected
                  ? "border-teal-500 bg-teal-50 ring-2 ring-teal-500"
                  : "border-slate-200 bg-white hover:border-teal-300 hover:bg-teal-50/50"
              }`}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-teal-950">{t(roleLabels[role])}</span>
                {selected ? (
                  <span className="rounded-full bg-teal-700 px-2 py-0.5 text-[10px] font-bold text-white">{t("Selected")}</span>
                ) : role !== "owner" ? (
                  !isDemo && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900">{t("Preview")}</span>
                ) : null}
              </span>
              <span className="mt-2 block text-xs leading-5 text-slate-600">{t(description)}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function RoleDemoPreview({
  user,
  role,
  summary,
  team,
  liveActivity,
  onReturn,
  onSelectRole,
  onLogout,
}: {
  user: CurrentUser;
  role: Exclude<RoleKey, "owner">;
  summary: DashboardSummary | null;
  team: TeamMember[];
  liveActivity: TeamLiveActivity | null;
  onReturn: () => void;
  onSelectRole: (role: Exclude<RoleKey, "owner">) => void;
  onLogout: () => void;
}) {
  const { language, setLanguage, t } = useI18n();
  const roleLabels: Record<RoleKey, TranslationKey> = {
    owner: "Owner",
    manager: "Manager",
    kitchen: "Kitchen",
    waiter: "Waiter",
  };
  const roleLabel = (value: RoleKey) => t(roleLabels[value]);
  const waiters = team.filter((employee) => employee.role_key === "waiter");
  const waiterIds = new Set(waiters.map((employee) => employee.user_id));
  const orders = (summary?.orders ?? []).filter((order) => {
    if (role === "waiter") return order.created_by ? waiterIds.has(order.created_by) : false;
    if (role === "kitchen") return ["new", "preparing", "ready"].includes(order.status);
    return true;
  });
  const managerSales = liveActivity?.managers.reduce((total, manager) => total + Number(manager.sales_today), 0) ?? 0;
  const managerPayments = liveActivity?.managers.reduce((total, manager) => total + manager.payments_today, 0) ?? 0;
  const waiterTotals = liveActivity?.waiters.reduce(
    (totals, waiter) => ({
      orders: totals.orders + waiter.orders_created,
      active: totals.active + waiter.active_orders,
      completed: totals.completed + waiter.completed_orders,
    }),
    { orders: 0, active: 0, completed: 0 },
  );
  const metrics =
    role === "manager"
      ? [
          { label: "Manager-recorded sales today" as TranslationKey, value: `₹${managerSales.toFixed(2)}` },
          { label: "Payments recorded today" as TranslationKey, value: String(managerPayments) },
          { label: "Pending purchase requests" as TranslationKey, value: String(liveActivity?.pending_purchase_requests ?? "—") },
          { label: "Pending Approvals" as TranslationKey, value: String(liveActivity?.pending_approvals ?? "—") },
        ]
      : role === "waiter"
        ? [
            { label: "Orders created" as TranslationKey, value: String(waiterTotals?.orders ?? "—") },
            { label: "Active orders" as TranslationKey, value: String(waiterTotals?.active ?? "—") },
            { label: "Completed orders" as TranslationKey, value: String(waiterTotals?.completed ?? "—") },
          ]
        : [
            { label: "Incoming orders" as TranslationKey, value: String(liveActivity?.kitchen.incoming_orders ?? "—") },
            { label: "Preparing" as TranslationKey, value: String(liveActivity?.kitchen.preparing_orders ?? "—") },
            { label: "Ready for Pickup" as TranslationKey, value: String(liveActivity?.kitchen.ready_orders ?? "—") },
          ];

  return (
    <div className="min-h-screen bg-[#f3f8f8] text-slate-900">
      <header className="sticky top-0 z-30 border-b border-teal-100 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-600 text-white shadow-sm shadow-teal-200" aria-hidden="true">Y</div>
            <div>
              <span className="text-lg font-extrabold tracking-tight text-teal-950">Yukti</span>
              <span className="ml-2 rounded-full border border-teal-200 bg-teal-50 px-2.5 py-0.5 text-[11px] font-semibold text-teal-800">{user.restaurant_name}</span>
              <p className="text-xs text-slate-500">{user.name} · {roleLabel(user.role)}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">
              {t("Role Preview")}: {roleLabel(role)}
            </span>
            <button onClick={onReturn} className="rounded-xl bg-teal-700 px-3 py-2 text-xs font-bold text-white hover:bg-teal-800">
              {t("Return to Owner Dashboard")}
            </button>
            <select
              aria-label={t("Language")}
              value={language}
              onChange={(event) => setLanguage(event.target.value as LangCode)}
              className="rounded-xl border border-teal-200 bg-white px-3 py-2 text-xs font-semibold text-teal-950 shadow-sm focus:border-teal-500 focus:outline-none"
            >
              <option value="en">{t("English")}</option>
              <option value="hi">{t("Hindi")}</option>
              <option value="te">{t("Telugu")}</option>
            </select>
            <button onClick={onLogout} className="rounded-xl border border-teal-200 bg-white px-3 py-2 text-xs font-semibold text-teal-700 hover:text-rose-700">
              {t("Sign out")}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-5 py-6">
        <RoleDashboardSelector
          selectedRole={role}
          canPreview={liveActivity !== null}
          onSelect={(selectedRole) => {
            if (selectedRole === "owner") {
              onReturn();
            } else {
              onSelectRole(selectedRole);
            }
          }}
        />
        <section className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4">
          <h1 className="text-lg font-extrabold text-amber-950">{t("Role Preview")} · {roleLabel(role)}</h1>
          <p className="mt-1 text-sm text-amber-900">{t("Read-only view — actions are disabled.")}</p>
        </section>

        <section aria-label={roleLabel(role)} className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {metrics.map((metric) => (
              <article key={metric.label} className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
                <h2 className="text-xs font-semibold text-slate-500">{t(metric.label)}</h2>
                <p className="mt-2 text-3xl font-extrabold tracking-tight text-teal-950">{metric.value}</p>
              </article>
            ))}
          </div>

          {role === "kitchen" && (
            <section className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-bold text-slate-900">{t("Shared kitchen queue")}</h2>
              <p className="mt-1 text-xs text-slate-500">{t("Kitchen")}: {team.filter((employee) => employee.role_key === "kitchen").map((employee) => employee.name).join(", ") || t("No employees yet.")}</p>
            </section>
          )}

          {role === "manager" && (
            <section className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-bold text-slate-900">{t("Manager")}</h2>
              <ul className="mt-3 divide-y divide-slate-100">
                {team.filter((employee) => employee.role_key === "manager").map((employee) => {
                  const activity = liveActivity?.managers.find((item) => item.user_id === employee.user_id);
                  return (
                    <li key={employee.user_id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                      <span className="font-semibold">{employee.name}</span>
                      <span className="text-slate-600">{t("Sales today")}: ₹{activity?.sales_today ?? "—"} · {t("Payments recorded today")}: {activity?.payments_today ?? "—"}</span>
                    </li>
                  );
                })}
                {team.filter((employee) => employee.role_key === "manager").length === 0 && <li className="py-2 text-sm text-slate-500">{t("No employees yet.")}</li>}
              </ul>
            </section>
          )}

          <section className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-bold text-slate-900">{t("Recent orders")}</h2>
            {orders.length ? (
              <ul className="mt-3 divide-y divide-slate-100">
                {orders.slice(0, 12).map((order) => (
                  <li key={order.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                    <div>
                      <p className="font-semibold text-slate-900">{order.reference_label}</p>
                      <p className="mt-1 text-xs text-slate-500">
                        {order.created_by_name ? t("Order created by {name}", { name: order.created_by_name }) : formatLocalizedDate(order.created_at, language)}
                        {order.items?.length ? ` · ${order.items.map((item) => `${item.qty} ${item.name}`).join(", ")}` : ""}
                      </p>
                    </div>
                    <span className="rounded-full bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800">
                      {t(order.status === "new" ? "New" : order.status === "preparing" ? "Preparing" : order.status === "ready" ? "Ready" : order.status === "served" ? "Served" : "Paid")}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-slate-500">{t(liveActivity ? "No recent orders." : "Live activity is not available.")}</p>
            )}
          </section>

          {role === "waiter" && (
            <section className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-bold text-slate-900">{t("Waiter")}</h2>
              <p className="mt-2 text-sm text-slate-600">{waiters.map((employee) => employee.name).join(", ") || t("No employees yet.")}</p>
            </section>
          )}
        </section>
      </main>
    </div>
  );
}

function YuktiDashboard({
  user,
  onLogout,
  onUserUpdated,
}: {
  user: CurrentUser;
  onLogout: () => void;
  onUserUpdated: (user: CurrentUser) => void;
}) {
  const { language, speechLanguage, setLanguage, t } = useI18n();
  const roleLabels: Record<RoleKey, TranslationKey> = {
    owner: "Owner",
    manager: "Manager",
    kitchen: "Kitchen",
    waiter: "Waiter",
  };
  const role = user.role;
  const roleLabel = (value: RoleKey) => t(roleLabels[value]);
  const [channelId, setChannelId] = useState<string>(CHANNELS[0].id);
  const [activeTab, setActiveTab] = useState<"operations" | "payments" | "inventory">("operations");

  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [teamLiveActivity, setTeamLiveActivity] = useState<TeamLiveActivity | null>(null);
  const [previewRole, setPreviewRole] = useState<Exclude<RoleKey, "owner"> | null>(null);
  const [invitations, setInvitations] = useState<TeamInvitation[]>([]);
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<RoleKey>("waiter");
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "upi">("cash");
  const [orderMethods, setOrderMethods] = useState<Record<string, "cash" | "upi">>({});
  const [payingOrderIds, setPayingOrderIds] = useState<Record<string, boolean>>({});
  const [updatingOrderIds, setUpdatingOrderIds] = useState<Record<string, boolean>>({});
  const [orderPaymentFilter, setOrderPaymentFilter] = useState<"all" | "unpaid" | "paid">("all");
  const [stockDrafts, setStockDrafts] = useState<Record<string, string>>({});
  const [recipeDrafts, setRecipeDrafts] = useState<Record<string, { ingredient_product_id: string; quantity_per_item: string }[]>>({});
  const [loading, setLoading] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [inviteSubmitting, setInviteSubmitting] = useState<boolean>(false);
  const authenticated = true;

  const [showConsentModal, setShowConsentModal] = useState<boolean>(false);
  const [banner, setBanner] = useState<{ kind: "success" | "error" | "warn"; text: string } | null>(null);
  const [latestAction, setLatestAction] = useState<ActionRecord | null>(null);
  const [voiceDiagnostics, setVoiceDiagnostics] = useState<VoiceDiagnostics | null>(null);
  const [nowMs, setNowMs] = useState<number>(Date.now());

  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordSeconds, setRecordSeconds] = useState<number>(0);
  const [customVoiceText, setCustomVoiceText] = useState<string>("");
  const [showVoicePresets, setShowVoicePresets] = useState<boolean>(true);
  const [voiceError, setVoiceErrorState] = useState<UiMessage | null>(null);
  const setVoiceError = useCallback((text: string | null) => {
    setVoiceErrorState(text === null ? null : makeUiMessage(text));
  }, []);
  const [voiceState, setVoiceState] = useState<"idle" | "listening" | "processing" | "created" | "clarification">("idle");

  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const audioProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const pcmChunksRef = useRef<Float32Array[]>([]);
  const sampleRateRef = useRef<number>(0);
  const recordingStartedAtRef = useRef<number>(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isRecordingRef = useRef<boolean>(false);
  const stopRequestedRef = useRef<boolean>(false);
  const microphoneRequestPendingRef = useRef<boolean>(false);
  const captureFinalizingRef = useRef<boolean>(false);
  const captureFailureRef = useRef<string | null>(null);
  const speechDetectedRef = useRef<boolean>(false);
  const speechActivityBlocksRef = useRef<number>(0);
  const lastSpeechAtRef = useRef<number>(0);
  const submissionInFlightRef = useRef<boolean>(false);
  const previousReadyOrderIdsRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    return () => {
      stopRequestedRef.current = true;
      isRecordingRef.current = false;
      if (timerRef.current) clearInterval(timerRef.current);
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
      if (audioProcessorRef.current) audioProcessorRef.current.onaudioprocess = null;
      try {
        audioProcessorRef.current?.disconnect();
        audioSourceRef.current?.disconnect();
      } catch {
        // The audio graph may already be disconnected during unmount.
      }
      void audioContextRef.current?.close();
    };
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [, d] = await Promise.all([fetchHealth(), fetchDashboardSummary(role)]);
      setSummary(d);
      if (d.channels?.length && !d.channels.some((channel) => channel.id === channelId)) {
        setChannelId(d.channels[0].id);
      }
      if (role === "owner") {
        const roster = await fetchTeam(role);
        setTeam(roster.employees);
        setInvitations(roster.invitations);
        setTeamLiveActivity(roster.live_activity);
      }
    } catch (e: unknown) {
      setBanner({ kind: "error", text: e instanceof Error ? e.message : "Unable to connect to backend" });
    } finally {
      setLoading(false);
    }
  }, [channelId, role]);

  async function handleRoleSelection(selectedRole: RoleKey) {
    if (!user.is_demo) {
      setPreviewRole(selectedRole === "owner" ? null : selectedRole);
      return;
    }
    if (selectedRole === role || isRecording || submitting) return;
    setSubmitting(true);
    try {
      await switchDemoRole(selectedRole);
      onUserUpdated(await fetchCurrentUser());
      setPreviewRole(null);
    } catch (error) {
      setBanner({ kind: "error", text: error instanceof Error ? error.message : "Could not switch demo role" });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDemoReset() {
    if (!user.is_demo || role !== "owner" || !window.confirm(t("Restore the demo workspace to its initial data?"))) return;
    setSubmitting(true);
    try {
      await resetDemoWorkspace();
      onUserUpdated(await fetchCurrentUser());
      setPreviewRole(null);
      setBanner({ kind: "success", text: "Demo data restored." });
      await refreshAll();
    } catch (error) {
      setBanner({ kind: "error", text: error instanceof Error ? error.message : "Could not restore demo data" });
    } finally {
      setSubmitting(false);
    }
  }

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    const timer = setInterval(() => void refreshAll(), 5000);
    return () => clearInterval(timer);
  }, [refreshAll]);

  useEffect(() => {
    if (!summary?.orders) return;
    const readyOrders = summary.orders.filter((ord) => ord.status === "ready");
    const currentReadyIds = new Set(readyOrders.map((ord) => ord.id));
    if (role === "waiter") {
      if (previousReadyOrderIdsRef.current !== null) {
        const newlyReady = readyOrders.filter((ord) => !previousReadyOrderIdsRef.current?.has(ord.id));
        if (newlyReady.length > 0) {
          const labels = newlyReady.map((ord) => ord.reference_label).join(", ");
          setBanner({ kind: "success", text: `Ready for pickup: ${labels}` });
        }
      }
      previousReadyOrderIdsRef.current = currentReadyIds;
    } else {
      previousReadyOrderIdsRef.current = null;
    }
  }, [role, summary?.orders]);

  useEffect(() => {
    if (role === "waiter" || role === "kitchen") setActiveTab("operations");
  }, [role]);

  useEffect(() => {
    setRecipeDrafts((existing) => {
      const next = { ...existing };
      for (const product of summary?.products ?? []) {
        if (next[product.id]) continue;
        next[product.id] = (summary?.recipe_mappings ?? [])
          .filter((recipe) => recipe.product_id === product.id)
          .map((recipe) => ({ ingredient_product_id: recipe.ingredient_product_id, quantity_per_item: recipe.quantity_per_item }));
      }
      return next;
    });
  }, [summary?.products, summary?.recipe_mappings]);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const handleTransmissionSubmit = useCallback(
    async (
      audioBlob: Blob,
      filename: string,
      simulatedTranscript?: string,
      speechLanguage?: LangCode,
    ) => {
      if (submissionInFlightRef.current) return;
      submissionInFlightRef.current = true;
      setSubmitting(true);
      setBanner(null);
      setVoiceError(null);
      setVoiceDiagnostics(null);
      try {
        const res = await postTransmission({
          role,
          channelId,
          audioBlob,
          filename,
          simulatedTranscript,
          speechLanguage,
        });
        const act = (res.action as unknown as ActionRecord) || null;
        setLatestAction(act);
        const txObj = res.transmission as { transcript?: string };
        const spoken = txObj?.transcript || simulatedTranscript || "";
        setVoiceDiagnostics(res.diagnostics);
        if (res.provider_status === "key_not_set" && !simulatedTranscript) {
          setVoiceState("idle");
          setVoiceError("STT backend is not configured — clip saved safely. Use a Voice Sample Clip below.");
          setBanner({
            kind: "warn",
            text: "STT backend not configured — clip saved safely. Tap any Voice Sample Clip below to test live action extraction.",
          });
        } else if (!spoken && !simulatedTranscript) {
          setVoiceState("idle");
          setVoiceError("No speech detected in the recording — please speak clearly and try again.");
          setBanner({
            kind: "warn",
            text: "No speech detected in the recording — please speak clearly and try again.",
          });
        } else if (act?.tier === "Hold") {
          setVoiceState("clarification");
          const q = (act.payload?.clarification_question as string) || "Could not resolve details — please repeat.";
          setBanner({ kind: "warn", text: `Held for clarification: ${q}` });
        } else if (act) {
          setVoiceState(act.type === "create_order" ? "created" : "idle");
          setBanner({ kind: "success", text: act.type === "create_order" ? "Order Created" : "The requested action is complete." });
        } else {
          setVoiceState("idle");
        }
        await refreshAll();
      } catch (e: unknown) {
        const err = e as Error & { status?: number };
        if (err.status === 403 && err.message.toLowerCase().includes("consent")) {
          setVoiceState("idle");
          setShowConsentModal(true);
          setBanner({ kind: "warn", text: "Please accept the voice recording privacy notice to unlock Push-to-Talk." });
        } else {
          setVoiceState("idle");
          const msg = err.message || "Voice transmission failed";
          setVoiceError(msg);
          setBanner({ kind: "error", text: "Voice transmission failed" });
        }
      } finally {
        submissionInFlightRef.current = false;
        setSubmitting(false);
      }
    },
    [channelId, refreshAll, role]
  );

  const stopRecording = useCallback((submitAfterStop = true) => {
    if (!isRecordingRef.current) return;
    stopRequestedRef.current = true;
    isRecordingRef.current = false;

    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setIsRecording(false);
    setRecordSeconds(0);
    captureFinalizingRef.current = true;

    const stream = mediaStreamRef.current;
    const context = audioContextRef.current;
    const processor = audioProcessorRef.current;
    const source = audioSourceRef.current;
    const chunks = pcmChunksRef.current;
    const sampleRate = sampleRateRef.current;
    const durationSeconds = (performance.now() - recordingStartedAtRef.current) / 1000;
    const speechDetected = speechDetectedRef.current;
    let cleanupFailed = false;

    mediaStreamRef.current = null;
    audioContextRef.current = null;
    audioProcessorRef.current = null;
    audioSourceRef.current = null;
    pcmChunksRef.current = [];
    sampleRateRef.current = 0;
    stream?.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    if (processor) {
      processor.onaudioprocess = null;
      try {
        processor.disconnect();
      } catch {
        cleanupFailed = true;
      }
    }
    if (source) {
      try {
        source.disconnect();
      } catch {
        cleanupFailed = true;
      }
    }

    void (async () => {
      try {
        if (context && context.state !== "closed") await context.close();
      } catch {
        setVoiceError("Audio capture could not be closed cleanly. Please reload and try again.");
        return;
      }
      try {
        if (cleanupFailed) {
          setVoiceError("Audio capture could not be stopped cleanly. Please reload and try again.");
          return;
        }
        const captureFailure = captureFailureRef.current;
        captureFailureRef.current = null;
        if (captureFailure) {
          setVoiceError(captureFailure);
          setVoiceState("idle");
          return;
        }

        if (!speechDetected) {
          setVoiceError("No speech was detected. Move closer to the microphone and try again.");
          setVoiceState("idle");
          return;
        }
        const sampleCount = chunks.reduce((total, chunk) => total + chunk.length, 0);
        if (sampleCount === 0) {
          setVoiceError("No microphone audio samples were captured. Check microphone access and try again.");
          setVoiceState("idle");
          return;
        }
        if (durationSeconds < 0.5 || sampleRate <= 0) {
          setVoiceError("The recording was too short to contain speech. Record for at least half a second and try again.");
          setVoiceState("idle");
          return;
        }

        const peakLevel = measurePcmPeak(chunks);
        if (peakLevel < 0.00005) {
          setVoiceError("No audible speech was captured. Check your microphone input level and try again.");
          setVoiceState("idle");
          return;
        }

        const blob = encodePcmWav(chunks, sampleRate);
        if (!submitAfterStop) {
          setVoiceState("idle");
          return;
        }
        setVoiceError(null);
        setVoiceState("processing");
        await handleTransmissionSubmit(blob, "ptt_clip.wav", undefined, speechLanguage);
      } catch (error) {
        setVoiceError(error instanceof Error ? error.message : "The audio capture could not be finalized.");
        setVoiceState("idle");
      } finally {
        captureFinalizingRef.current = false;
      }
    })();
  }, [handleTransmissionSubmit, speechLanguage]);

  const startRecording = useCallback(async () => {
    if (
      isRecordingRef.current ||
      microphoneRequestPendingRef.current ||
      captureFinalizingRef.current ||
      isRecording ||
      submitting ||
      submissionInFlightRef.current
    ) return;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof AudioContext === "undefined") {
      setVoiceError("Microphone capture is unavailable in this browser. Use Yukti in Chrome over HTTPS or localhost.");
      return;
    }

    setVoiceError(null);
    setBanner(null);
    setVoiceState("listening");
    isRecordingRef.current = true;
    stopRequestedRef.current = false;
    captureFailureRef.current = null;
    speechDetectedRef.current = false;
    speechActivityBlocksRef.current = 0;
    lastSpeechAtRef.current = 0;
    pcmChunksRef.current = [];
    setVoiceDiagnostics(null);

    try {
      microphoneRequestPendingRef.current = true;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      microphoneRequestPendingRef.current = false;
      mediaStreamRef.current = stream;
      if (stopRequestedRef.current || !isRecordingRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
        return;
      }

      const audioTracks = stream.getAudioTracks();
      const activeTrack = audioTracks.find((track) => track.readyState === "live" && track.enabled);
      if (!stream.active || !activeTrack) {
        throw new Error("No active microphone audio track was found. Check your microphone and try again.");
      }

      activeTrack.onended = () => {
        if (!isRecordingRef.current) return;
        captureFailureRef.current = "The microphone disconnected during recording. Check the device and try again.";
        stopRecording();
      };

      const context = new AudioContext({ latencyHint: "interactive" });
      audioContextRef.current = context;
      await context.resume();
      if (stopRequestedRef.current || !isRecordingRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
        audioContextRef.current = null;
        await context.close();
        return;
      }

      const source = context.createMediaStreamSource(stream);
      const processor = context.createScriptProcessor(4096, 1, 1);
      audioSourceRef.current = source;
      audioProcessorRef.current = processor;
      sampleRateRef.current = context.sampleRate;
      processor.onaudioprocess = (event) => {
        const input = event.inputBuffer.getChannelData(0);
        if (isRecordingRef.current && input.length > 0) {
          const sampleChunk = new Float32Array(input);
          pcmChunksRef.current.push(sampleChunk);
          const now = performance.now();
          if (isVoiceActivityBlock(sampleChunk)) {
            speechActivityBlocksRef.current += 1;
            if (speechActivityBlocksRef.current >= 3) {
              speechDetectedRef.current = true;
              lastSpeechAtRef.current = now;
            }
          } else {
            speechActivityBlocksRef.current = 0;
            if (
              speechDetectedRef.current &&
              lastSpeechAtRef.current > 0 &&
              now - lastSpeechAtRef.current >= 1200
            ) {
              stopRecording();
            }
          }
        }
        for (let channel = 0; channel < event.outputBuffer.numberOfChannels; channel++) {
          event.outputBuffer.getChannelData(channel).fill(0);
        }
      };
      source.connect(processor);
      processor.connect(context.destination);
      recordingStartedAtRef.current = performance.now();
      setIsRecording(true);
      setRecordSeconds(0);
      timerRef.current = setInterval(() => {
        const elapsedMs = performance.now() - recordingStartedAtRef.current;
        setRecordSeconds(Math.floor(elapsedMs / 1000));
        if ((!speechDetectedRef.current && elapsedMs >= 8000) || elapsedMs >= 60000) {
          stopRecording();
        }
      }, 250);
    } catch (error) {
      stopRequestedRef.current = true;
      isRecordingRef.current = false;
      microphoneRequestPendingRef.current = false;
      mediaStreamRef.current?.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
      mediaStreamRef.current = null;
      audioProcessorRef.current?.disconnect();
      audioProcessorRef.current = null;
      audioSourceRef.current?.disconnect();
      audioSourceRef.current = null;
      const context = audioContextRef.current;
      audioContextRef.current = null;
      if (context && context.state !== "closed") void context.close();
      setIsRecording(false);
      setRecordSeconds(0);
      pcmChunksRef.current = [];
      setVoiceState("idle");
      const errorName = error instanceof DOMException ? error.name : "";
      const message = errorName === "NotAllowedError" || errorName === "SecurityError"
        ? "Microphone permission was denied. Allow microphone access for Yukti in Chrome site settings and try again."
        : errorName === "NotFoundError" || errorName === "DevicesNotFoundError"
        ? "No microphone was found. Connect or select a microphone, then try again."
        : errorName === "NotReadableError" || errorName === "AbortError"
        ? "The microphone could not be started. Check whether another app is using it and try again."
        : error instanceof Error
        ? error.message
        : "The microphone could not be started. Check your device and permission settings.";
      setVoiceError(message);
    }
  }, [isRecording, stopRecording, submitting]);

  useEffect(() => {
    const onBlurOrHide = () => {
      if (isRecording) stopRecording();
    };
    window.addEventListener("blur", onBlurOrHide);
    document.addEventListener("visibilitychange", onBlurOrHide);
    return () => {
      window.removeEventListener("blur", onBlurOrHide);
      document.removeEventListener("visibilitychange", onBlurOrHide);
    };
  }, [isRecording, stopRecording]);

  const handleAcceptConsent = async () => {
    try {
      await postConsent(role, "v1");
      setShowConsentModal(false);
      setBanner({ kind: "success", text: `Voice access enabled for ${role.toUpperCase()}.` });
    } catch (e: unknown) {
      setBanner({ kind: "error", text: e instanceof Error ? e.message : "Could not save consent" });
    }
  };

  const handleActionDecision = async (actionId: string, decision: "approve" | "reject" | "undo") => {
    try {
      await postActionDecision(role, actionId, decision);
      setBanner({
        kind: "success",
        text:
        decision === "undo"
          ? "Action undone within 30s safety window."
          : `Purchase request ${decision === "approve" ? "approved" : "rejected"} by ${role.toUpperCase()}.`,
      });
      if (latestAction?.id === actionId && decision === "undo") {
        setLatestAction({ ...latestAction, status: "undone" });
      }
      await refreshAll();
    } catch (e: unknown) {
      const err = e as Error & { status?: number };
      if (err.status === 403) {
        setBanner({
          kind: "error",
          text: `Access Denied (403): ${role.toUpperCase()} cannot ${decision} purchase requests. Switch to Manager or Owner.`,
        });
      } else {
        setBanner({ kind: "error", text: err.message || `Failed to ${decision}` });
      }
    }
  };

  const handleMarkPaid = async (orderId: string, methodOverride?: "cash" | "upi") => {
    if (payingOrderIds[orderId]) return;
    const existingOrder = summary?.orders.find((o) => o.id === orderId);
    if (existingOrder?.status === "paid") {
      setBanner({
        kind: "warn",
        text: `Order ${existingOrder.reference_label} is already paid via ${(existingOrder.payment_method ?? "cash").toUpperCase()}.`,
      });
      return;
    }

    const methodToUse = methodOverride ?? orderMethods[orderId] ?? paymentMethod;
    setPayingOrderIds((prev) => ({ ...prev, [orderId]: true }));
    try {
      const res = await postMarkOrderPaid(role, orderId, methodToUse);
      setSummary((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          today_sales_total: res.today_sales_total,
          today_paid_orders_count: res.today_paid_orders_count ?? prev.today_paid_orders_count,
          weekly_sales_total: res.weekly_sales_total ?? prev.weekly_sales_total,
          orders: prev.orders.map((ord) =>
            ord.id === orderId
              ? {
                  ...ord,
                  status: "paid",
                  payment_method: res.payment_method ?? methodToUse,
                  paid_at: res.paid_at ?? ord.paid_at ?? new Date().toISOString(),
                }
              : ord
          ),
        };
      });
      setBanner({
        kind: res.already_paid ? "warn" : "success",
        text: res.already_paid
          ? `Order was already paid via ${(res.payment_method ?? methodToUse).toUpperCase()} · Today's Sales: ₹${res.today_sales_total}`
          : `Payment recorded via ${methodToUse.toUpperCase()} · Today's Sales: ₹${res.today_sales_total}`,
      });
      await refreshAll();
    } catch (e: unknown) {
      setBanner({ kind: "error", text: e instanceof Error ? e.message : "Failed to mark paid" });
    } finally {
      setPayingOrderIds((prev) => {
        const next = { ...prev };
        delete next[orderId];
        return next;
      });
    }
  };

  const handleOrderStatus = async (orderId: string, status: "preparing" | "ready" | "served") => {
    if (updatingOrderIds[orderId]) return;
    setUpdatingOrderIds((prev) => ({ ...prev, [orderId]: true }));
    try {
      await postOrderStatus(role, orderId, status);
      const targetOrder = summary?.orders.find((o) => o.id === orderId);
      setBanner({
        kind: "success",
        text: `${targetOrder?.reference_label || "Order"} marked ${status}.`,
      });
      await refreshAll();
    } catch (error) {
      setBanner({ kind: "error", text: error instanceof Error ? error.message : "Could not update order" });
    } finally {
      setUpdatingOrderIds((prev) => {
        const next = { ...prev };
        delete next[orderId];
        return next;
      });
    }
  };

  const handleStockSave = async (productId: string, currentQty: string) => {
    try {
      await putInventory(role, productId, Number(stockDrafts[productId] ?? currentQty));
      setBanner({ kind: "success", text: "Stock quantity updated." });
      await refreshAll();
    } catch (error) {
      setBanner({ kind: "error", text: error instanceof Error ? error.message : "Could not update stock" });
    }
  };

  const handleRecipeSave = async (productId: string) => {
    try {
      await putRecipe(role, productId, (recipeDrafts[productId] || []).map((recipe) => ({ ingredient_product_id: recipe.ingredient_product_id, quantity_per_item: Number(recipe.quantity_per_item) })));
      setBanner({ kind: "success", text: "Ingredient consumption saved for this menu item." });
      await refreshAll();
    } catch (error) {
      setBanner({ kind: "error", text: error instanceof Error ? error.message : "Could not save recipe" });
    }
  };

  const handleCreateInvite = async () => {
    setInviteSubmitting(true);
    setInviteCode(null);
    try {
      const invite = await createTeamInvite({ name: inviteName, email: inviteEmail, role_key: inviteRole });
      setInviteCode(invite.join_code);
      setBanner({
        kind: "success",
        text: t("Invitation saved. Share the one-time code with {email}.", { email: invite.email }),
      });
      setInviteName("");
      setInviteEmail("");
      await refreshAll();
    } catch (error) {
      setBanner({ kind: "error", text: error instanceof Error ? error.message : "Could not create invite" });
    } finally {
      setInviteSubmitting(false);
    }
  };

  const handleDeleteTx = async (txId: string) => {
    try {
      await deleteTransmission(role, txId);
      setBanner({ kind: "success", text: "Voice transmission deleted and audit-logged." });
      await refreshAll();
    } catch (e: unknown) {
      const err = e as Error & { status?: number };
      if (err.status === 403) {
        setBanner({ kind: "error", text: "Access Denied (403): Only the Owner can delete voice records." });
      } else {
        setBanner({ kind: "error", text: err.message || "Delete failed" });
      }
    }
  };

  const lowStockCount =
    summary?.products.filter((p) => Number(p.stock_qty) <= Number(p.low_threshold)).length ?? 0;
  const activeOrdersCount =
    summary?.orders.filter((o) => o.status !== "paid").length ?? 0;
  const pendingPaymentCount = summary?.pending_payment_count ?? activeOrdersCount;
  const paidOrdersCount = summary?.orders.filter((o) => o.status === "paid").length ?? 0;
  const activeChannels = summary?.channels?.length ? summary.channels : authenticated ? [] : CHANNELS;
  const kitchenNewCount = summary?.orders.filter((o) => o.status === "new").length ?? 0;
  const kitchenPreparingCount = summary?.orders.filter((o) => o.status === "preparing").length ?? 0;
  const kitchenReadyCount = summary?.ready_orders_count ?? (summary?.orders.filter((o) => o.status === "ready").length ?? 0);
  const avgOrderValue =
    summary && summary.today_paid_orders_count > 0
      ? (Number(summary.today_sales_total) / summary.today_paid_orders_count).toFixed(2)
      : "0.00";
  const completionRate =
    summary && (summary.total_orders ?? 0) > 0
      ? Math.round(((summary.completed_orders ?? 0) / (summary.total_orders ?? 1)) * 100)
      : 0;
  const undoRemainingSec =
    latestAction?.status === "applied" && latestAction.undo_until
      ? Math.max(0, Math.ceil((new Date(latestAction.undo_until).getTime() - nowMs) / 1000))
      : 0;

  if (previewRole && role === "owner" && !user.is_demo) {
    return (
      <RoleDemoPreview
        user={user}
        role={previewRole}
        summary={summary}
        team={team}
        liveActivity={teamLiveActivity}
        onReturn={() => setPreviewRole(null)}
        onSelectRole={setPreviewRole}
        onLogout={onLogout}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#f3f8f8] text-slate-900">
      {/* Top Teal & White Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-teal-100 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-3.5">
          {/* Brand Identity */}
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-600 text-white shadow-sm shadow-teal-200">
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z" />
              </svg>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-lg font-extrabold tracking-tight text-teal-950">Yukti</span>
                <span className="rounded-full border border-teal-200 bg-teal-50 px-2.5 py-0.5 text-[11px] font-semibold text-teal-800">
                  {user.restaurant_name || t("Restaurant workspace")}
                </span>
              </div>
              <p className="text-xs text-slate-500">{t("Your Business. Your Voice. Your Intelligence.")}</p>
            </div>
          </div>

          {/* Account and language controls */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-2 rounded-xl border border-teal-200 bg-white px-3 py-2 text-xs">
              <span className="font-semibold text-teal-950">{user.name} · {roleLabel(role)}</span>
              {user.is_demo && <span className="rounded-full bg-amber-100 px-2 py-1 text-[10px] font-bold text-amber-900">{t("Public Demo")}</span>}
              <button onClick={onLogout} className="border-l border-teal-100 pl-2 font-semibold text-teal-700 hover:text-rose-700">{t("Sign out")}</button>
            </div>

            <select
              aria-label={t("Language")}
              value={language}
              onChange={(e) => setLanguage(e.target.value as LangCode)}
              className="rounded-xl border border-teal-200 bg-white px-3 py-2 text-xs font-semibold text-teal-950 shadow-sm focus:border-teal-500 focus:outline-none"
            >
              <option value="en">{t("English")}</option>
              <option value="hi">{t("Hindi")}</option>
              <option value="te">{t("Telugu")}</option>
            </select>

          </div>
        </div>
      </header>

      {(user.is_demo || role === "owner") && (
        <div className="mx-auto max-w-7xl px-5 pt-4">
          <RoleDashboardSelector
            selectedRole={user.is_demo ? role : previewRole ?? "owner"}
            canPreview={
              user.is_demo
                ? !isRecording && !submitting && voiceState !== "listening" && voiceState !== "processing"
                : teamLiveActivity !== null && !isRecording && !submitting && voiceState !== "listening" && voiceState !== "processing"
            }
            isDemo={user.is_demo}
            onSelect={(selectedRole) => void handleRoleSelection(selectedRole)}
          />
        </div>
      )}

      {user.is_demo && (
        <section className="mx-auto mt-4 flex max-w-7xl flex-wrap items-center justify-between gap-3 px-5">
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            <p className="font-bold">{t("Public Demo")}</p>
            <p className="mt-1 text-xs">{t("This is an isolated demo workspace. Changes affect only this demo.")}</p>
          </div>
          {role === "owner" && (
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleDemoReset()}
              className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-bold text-amber-950 hover:bg-amber-100 disabled:opacity-50"
            >
              {t("Reset demo data")}
            </button>
          )}
        </section>
      )}

      {/* Notification Banner */}
      {banner && (
        <div className="mx-auto mt-4 max-w-7xl px-5">
          <div
            className={`flex items-center justify-between rounded-xl border px-4 py-3 text-sm font-medium shadow-sm ${
              banner.kind === "error"
                ? "border-rose-200 bg-rose-50 text-rose-900"
                : banner.kind === "warn"
                ? "border-amber-200 bg-amber-50 text-amber-900"
                : "border-teal-300 bg-teal-50 text-teal-950"
            }`}
          >
            <div className="flex items-center gap-2.5">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  banner.kind === "error"
                    ? "bg-rose-500"
                    : banner.kind === "warn"
                    ? "bg-amber-500"
                    : "bg-teal-600"
                }`}
              />
              <span>{renderUiMessage(makeUiMessage(banner.text, t, banner.kind === "error"), t)}</span>
            </div>
            <button onClick={() => setBanner(null)} className="ml-4 text-xs font-bold opacity-75 hover:opacity-100">
              {t("Dismiss")}
            </button>
          </div>
        </div>
      )}

      {/* Main Content Container */}
      <main className={`mx-auto space-y-6 px-5 py-6 ${role === "waiter" ? "max-w-xl" : "max-w-7xl"}`}>
        {/* Top Metrics Strip */}
        <section className={`grid gap-4 ${role === "waiter" ? "grid-cols-2" : role === "kitchen" ? "grid-cols-3" : "grid-cols-2 lg:grid-cols-4"}`}>
          {(role === "owner" || role === "manager") && <div className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">{t("Today’s Revenue")}</span>
              <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-800">
                {t(authenticated ? "Live" : "Sample data")}
              </span>
            </div>
            <div className="mt-2 text-3xl font-extrabold tracking-tight text-teal-950">
              ₹{summary?.today_sales_total ?? "0.00"}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {t("{count} settled today · {pending} pending · {timezone}", {
                count: summary?.today_paid_orders_count ?? 0,
                pending: pendingPaymentCount,
                timezone: summary?.shop_timezone ?? "Asia/Kolkata",
              })}
            </p>
            {summary?.today_payment_breakdown && (
              <p className="mt-1 text-[11px] font-semibold text-teal-800">
                {t("Cash")} ₹{summary.today_payment_breakdown.cash_total} · {t("UPI")} ₹{summary.today_payment_breakdown.upi_total}
              </p>
            )}
          </div>}

          {role === "kitchen" ? (
            <>
              <div className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
                <span className="text-xs font-semibold text-slate-500">{t("New Orders")}</span>
                <div className="mt-2 text-3xl font-extrabold tracking-tight text-amber-700">{kitchenNewCount}</div>
                <p className="mt-1 text-xs text-slate-500">{t("Waiting to start")}</p>
              </div>
              <div className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
                <span className="text-xs font-semibold text-slate-500">{t("Preparing")}</span>
                <div className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900">{kitchenPreparingCount}</div>
                <p className="mt-1 text-xs text-slate-500">{t("Currently cooking")}</p>
              </div>
              <div className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
                <span className="text-xs font-semibold text-slate-500">{t("Ready for Pickup")}</span>
                <div className="mt-2 text-3xl font-extrabold tracking-tight text-teal-700">{kitchenReadyCount}</div>
                <p className="mt-1 text-xs text-slate-500">{t("Waiting for waiter")}</p>
              </div>
            </>
          ) : (
            <div className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
              <span className="text-xs font-semibold text-slate-500">{t(role === "waiter" ? "Ready for pickup" : "Live Kitchen Orders")}</span>
              <div className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900">{role === "waiter" ? kitchenReadyCount : activeOrdersCount}</div>
              <p className="mt-1 text-xs font-medium text-teal-700">{role === "waiter" ? t("Ready orders") : t("{pending} pending · {completed} completed", { pending: summary?.pending_orders ?? activeOrdersCount, completed: summary?.completed_orders ?? 0 })}</p>
            </div>
          )}

          {role === "waiter" && (
            <div className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
              <span className="text-xs font-semibold text-slate-500">{t("Active Orders")}</span>
              <div className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900">{activeOrdersCount}</div>
              <p className="mt-1 text-xs text-slate-500">{t("In progress / unpaid")}</p>
            </div>
          )}

          {(role === "owner" || role === "manager") && <div className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
            <span className="text-xs font-semibold text-slate-500">{t("Low Stock Items")}</span>
            <div className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900">{lowStockCount}</div>
            <p className="mt-1 text-xs text-slate-500">{t("Below reorder threshold")}</p>
          </div>}

          {(role === "owner" || role === "manager") && <div className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
            <span className="text-xs font-semibold text-slate-500">{t("Pending Approvals")}</span>
            <div className="mt-2 text-3xl font-extrabold tracking-tight text-teal-700">
              {summary?.pending_approvals.length ?? 0}
            </div>
            <p className="mt-1 text-xs text-slate-500">{t("Manager / Owner sign-off")}</p>
          </div>}
        </section>

        {role === "owner" && !user.is_demo && (
          <section className="grid gap-5 lg:grid-cols-2">
            <div className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div><h2 className="text-sm font-bold text-slate-900">{t("Employees & Team")}</h2><p className="text-xs text-slate-500">{t("Restaurant members and access roles")}</p></div>
              </div>
              <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void handleCreateInvite(); }}>
                <label className="text-xs font-semibold text-slate-700">{t("Employee name")}
                  <input autoComplete="name" maxLength={120} required value={inviteName} onChange={(event) => setInviteName(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-normal" />
                </label>
                <label className="text-xs font-semibold text-slate-700">{t("Employee email")}
                  <input type="email" autoComplete="email" maxLength={254} required value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-normal" />
                </label>
                <label className="text-xs font-semibold text-slate-700">{t("Role")}
                  <select aria-label={t("Role")} value={inviteRole} onChange={(event) => setInviteRole(event.target.value as RoleKey)} className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
                    <option value="owner">{t("Owner")}</option><option value="manager">{t("Manager")}</option><option value="waiter">{t("Waiter")}</option><option value="kitchen">{t("Kitchen")}</option>
                  </select>
                </label>
                <button disabled={inviteSubmitting} className="self-end rounded-lg bg-teal-700 px-3 py-2.5 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-60">
                  {inviteSubmitting ? t("Please wait…") : t("Send employee invitation")}
                </button>
              </form>
              {inviteCode && <button onClick={() => void navigator.clipboard?.writeText(inviteCode)} className="mt-3 w-full rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-left font-mono text-sm text-teal-950">{t("Invite code: {code} · copy", { code: inviteCode })}</button>}
              <h3 className="mt-5 text-xs font-bold uppercase tracking-wide text-slate-500">{t("Current employees")}</h3>
              <ul className="mt-2 divide-y divide-slate-100">
                {team.map((employee) => <li key={employee.user_id} className="flex justify-between gap-2 py-2 text-sm"><span className="font-semibold">{employee.name}<span className="ml-2 text-xs font-normal text-slate-500">{employee.email}</span></span><span className="shrink-0 text-xs capitalize text-teal-800">{roleLabel(employee.role_key)}</span></li>)}
              </ul>
              {team.length === 0 && <p className="mt-2 text-sm text-slate-500">{t("No employees yet.")}</p>}
              <h3 className="mt-5 text-xs font-bold uppercase tracking-wide text-slate-500">{t("Pending invitations")}</h3>
              <ul className="mt-2 divide-y divide-slate-100">
                {invitations.map((invite) => <li key={invite.id} className="flex justify-between gap-2 py-2 text-sm"><span className="font-semibold">{invite.name}<span className="ml-2 text-xs font-normal text-slate-500">{invite.email}</span></span><span className="shrink-0 text-xs text-teal-800">{roleLabel(invite.role_key)} · {t("Activation code")}</span></li>)}
              </ul>
              {invitations.length === 0 && <p className="mt-2 text-sm text-slate-500">{t("No pending invitations.")}</p>}
            </div>
            <div className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
                <div className="flex items-center justify-between"><div><h2 className="text-sm font-bold text-slate-900">{t("Analytics & Business Insights")}</h2><p className="text-xs text-slate-500">{t("Live figures from recorded payments & orders")}</p></div><div className="text-right"><p className="text-xs text-slate-500">{t("Last 7 days")}</p><p className="font-extrabold text-teal-900">₹{summary?.weekly_sales_total ?? "0.00"}</p></div></div>
                <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
                  <p className="rounded-lg bg-teal-50 p-3">{t("Avg order value")}<br/><strong>₹{avgOrderValue}</strong></p>
                  <p className="rounded-lg bg-slate-50 p-3">{t("Completion rate")}<br/><strong>{completionRate}%</strong></p>
                  <p className="rounded-lg bg-teal-50 p-3">{t("Most ordered")}<br/><strong>{summary?.most_ordered_dish?.name || t("No sales yet")}</strong></p>
                  <p className="rounded-lg bg-slate-50 p-3">{t("Least ordered")}<br/><strong>{summary?.least_ordered_dish?.name || t("No sales yet")}</strong></p>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">{summary?.daily_sales?.map((sale) => <span key={sale.entry_date} className="rounded-md border border-slate-100 px-2 py-1 text-xs">{sale.entry_date}: ₹{sale.total}</span>)}</div>
                <div className="mt-4 border-t border-slate-100 pt-3"><p className="mb-1 text-xs font-bold uppercase text-slate-500">{t("Voice activity · 7 days")}</p>{summary?.employee_activity?.map((employee) => <p key={employee.user_id} className="flex justify-between py-1 text-xs"><span>{employee.name} · {roleLabel(employee.role_key)}</span><span>{t("{count} updates", { count: employee.voice_updates })}</span></p>)}</div>
            </div>
          </section>
        )}

        {role === "owner" && (
          <section className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm" aria-labelledby="team-live-view-heading">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 id="team-live-view-heading" className="text-sm font-bold text-slate-900">{t("Team Live View")}</h2>
                <p className="text-xs text-slate-500">{t("Live operations by role")}</p>
              </div>
            </div>
            <div className="mt-4 grid gap-4 lg:grid-cols-3">
              {(["manager", "waiter", "kitchen"] as const).map((teamRole) => {
                const employees = team.filter((employee) => employee.role_key === teamRole);
                return (
                  <article key={teamRole} className="rounded-xl border border-slate-100 bg-slate-50 p-4">
                    <h3 className="text-sm font-bold text-teal-950">{roleLabel(teamRole)}</h3>

                    {teamRole === "manager" && (
                      <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                        <p className="rounded-lg bg-white p-2 text-slate-600">{t("Pending purchase requests")}<br /><strong className="text-slate-900">{teamLiveActivity?.pending_purchase_requests ?? "—"}</strong></p>
                        <p className="rounded-lg bg-white p-2 text-slate-600">{t("Pending Approvals")}<br /><strong className="text-slate-900">{teamLiveActivity?.pending_approvals ?? "—"}</strong></p>
                      </div>
                    )}
                    {teamRole === "kitchen" && (
                      <div className="mt-3 rounded-lg bg-white p-2 text-xs">
                        <p className="font-semibold text-slate-700">{t("Shared kitchen queue")}</p>
                        <p className="mt-1 text-slate-600">
                          {t("Incoming orders")}: {teamLiveActivity?.kitchen.incoming_orders ?? "—"} · {t("Preparing")}: {teamLiveActivity?.kitchen.preparing_orders ?? "—"} · {t("Ready for Pickup")}: {teamLiveActivity?.kitchen.ready_orders ?? "—"}
                        </p>
                      </div>
                    )}

                    <ul className="mt-3 divide-y divide-slate-200">
                      {employees.map((employee) => {
                        const managerActivity = teamLiveActivity?.managers.find((item) => item.user_id === employee.user_id);
                        const waiterActivity = teamLiveActivity?.waiters.find((item) => item.user_id === employee.user_id);
                        return (
                          <li key={employee.user_id} className="py-2">
                            <p className="text-sm font-semibold text-slate-900">{employee.name}</p>
                            <p className="text-xs text-slate-500">{employee.email}</p>
                            {teamRole === "manager" && (
                              <p className="mt-1 text-xs text-slate-600">
                                {managerActivity
                                  ? `${t("Sales today")}: ₹${managerActivity.sales_today} · ${t("Payments recorded today")}: ${managerActivity.payments_today}`
                                  : t("No activity yet.")}
                              </p>
                            )}
                            {teamRole === "waiter" && (
                              <p className="mt-1 text-xs text-slate-600">
                                {waiterActivity
                                  ? `${t("Orders created")}: ${waiterActivity.orders_created} · ${t("Active orders")}: ${waiterActivity.active_orders} · ${t("Completed orders")}: ${waiterActivity.completed_orders}`
                                  : t("No activity yet.")}
                              </p>
                            )}
                          </li>
                        );
                      })}
                      {employees.length === 0 && <li className="py-2 text-xs text-slate-500">{t("No employees yet.")}</li>}
                    </ul>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {/* Main Workspace */}
        <div className={role === "waiter" || role === "kitchen" ? "space-y-6" : "grid grid-cols-1 gap-6 lg:grid-cols-12"}>
          {/* Voice Walkie-Talkie & Live Action Feed */}
          {role !== "kitchen" && (
          <div className={role === "waiter" ? "space-y-6" : "space-y-6 lg:col-span-5"}>
            <VoiceCommandPanel
              role={role}
              channels={activeChannels}
              channelId={channelId}
              onChannelChange={setChannelId}
              authenticated={authenticated}
              demoMode={user.is_demo}
              isRecording={isRecording}
              recordSeconds={recordSeconds}
              submitting={submitting}
              voiceState={voiceState}
              onStartRecording={startRecording}
              onStopRecording={stopRecording}
              voiceDiagnostics={voiceDiagnostics}
              latestAction={latestAction}
              undoRemainingSec={undoRemainingSec}
              onUndoAction={(id) => void handleActionDecision(id, "undo")}
              formatActionSummary={(action) => formatActionSummary(action, t)}
              voicePresets={VOICE_PRESETS}
              showVoicePresets={showVoicePresets}
              onToggleVoicePresets={() => setShowVoicePresets(!showVoicePresets)}
              customVoiceText={customVoiceText}
              onCustomVoiceTextChange={setCustomVoiceText}
              onSubmitPreset={(utterance) => void handleTransmissionSubmit(createSilentWavBlob(), "sample_clip.wav", utterance)}
              onSubmitCustomText={(text) => {
                void handleTransmissionSubmit(createSilentWavBlob(), "custom_clip.wav", text);
                setCustomVoiceText("");
              }}
              subtitle={role === "waiter" ? t("Take voice orders in English or Telugu") : undefined}
              voiceError={voiceError}
            />

            {/* Live Transmission Feed & Multilingual Captions */}
            {(role === "owner" || role === "manager") && <section className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">{t("Team Voice Feed")}</h2>
                  <p className="text-xs text-slate-500">{t("Original speech + live translated captions")}</p>
                </div>
                <button
                  onClick={refreshAll}
                  className="rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800 hover:bg-teal-100"
                >
                  {t("Refresh")}
                </button>
              </div>

              <div className="mt-4 space-y-3">
                {loading ? (
                  <p className="text-xs text-slate-400">{t("Loading voice feed...")}</p>
                ) : !summary?.recent_transmissions.length ? (
                  <div className="rounded-xl border border-dashed border-teal-200 bg-teal-50/40 p-5 text-center text-xs text-slate-500">
                    {t("No voice clips recorded yet. Hold the teal mic button or play a sample clip above.")}
                  </div>
                ) : (
                  summary.recent_transmissions.map((tx) => {
                    const preferred = tx.translations?.find((translation) => translation.target_language === language);
                    return (
                      <div key={tx.id} className="rounded-xl border border-slate-200/90 bg-white p-3.5 shadow-2xs">
                        <div className="flex items-center justify-between text-xs">
                          <div className="flex items-center gap-2">
                            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-teal-100 text-[11px] font-bold text-teal-800">
                              {(tx.sender_name || "S")[0]}
                            </span>
                            <span className="font-bold text-slate-800">{tx.sender_name || t("Staff")}</span>
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                              {tx.provider_used}
                            </span>
                          </div>
                          {role === "owner" && (
                            <button
                              onClick={() => handleDeleteTx(tx.id)}
                              className="text-[11px] font-semibold text-slate-400 hover:text-rose-600"
                            >
                              {t("Delete")}
                            </button>
                          )}
                        </div>

                        <p className="mt-2 text-sm font-semibold text-slate-900">
                          {tx.transcript || t("(Audio stored — STT key not set)")}
                        </p>

                        {preferred && (
                          <div className="mt-2 flex items-center gap-2 rounded-lg bg-teal-50/80 px-2.5 py-1.5 text-xs text-teal-950">
                            <span className="shrink-0 rounded bg-white px-1.5 py-0.5 text-[10px] font-bold text-teal-800 shadow-2xs">
                              {t("{language} Caption", { language: language.toUpperCase() })}
                            </span>
                            <span>{preferred.text}</span>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </section>}
          </div>
          )}

          {/* Orders, Approvals & Stock */}
          <div className={role === "waiter" || role === "kitchen" ? "space-y-6" : "space-y-6 lg:col-span-7"}>
            {(role === "owner" || role === "manager") && <section className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">{t("Purchase Approvals (Red-Tier Guardrail)")}</h2>
                  <p className="text-xs text-slate-500">
                    {t("Protected by server RBAC — only Manager or Owner can approve")}
                  </p>
                </div>
                <span className="rounded-full bg-teal-50 px-2.5 py-1 text-xs font-bold text-teal-800">
                  {t("{count} Pending", { count: summary?.pending_approvals.length ?? 0 })}
                </span>
              </div>

              <div className="mt-3 space-y-2.5">
                {!summary?.pending_approvals.length ? (
                  <p className="rounded-xl bg-slate-50 px-4 py-3 text-xs text-slate-500">
                    {t("All purchase requests are clear. Try the “Stock & Purchase” clip to raise one by voice.")}
                  </p>
                ) : (
                  summary.pending_approvals.map((act) => (
                    <div
                      key={act.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50/40 p-3.5"
                    >
                      <div>
                        <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-800">
                          {t("Needs Sign-Off")}
                        </span>
                        <p className="mt-1 text-sm font-bold text-slate-900">
                          {String(act.payload.quantity ?? "")} {String(act.payload.unit ?? "")}{" "}
                          {String(act.payload.product_name ?? "")}
                        </p>
                        <p className="text-xs text-slate-600">
                          {t("Needed by: {date}", { date: String(act.payload.needed_by ?? t("Next delivery")) })}
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => handleActionDecision(act.id, "approve")}
                          className="rounded-xl bg-teal-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-teal-700"
                        >
                          {t("Approve")}
                        </button>
                        <button
                          onClick={() => handleActionDecision(act.id, "reject")}
                          className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          {t("Reject")}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
              {(summary?.purchase_requests?.length ?? 0) > 0 && <div className="mt-4 border-t border-slate-100 pt-3">
                <h3 className="mb-2 text-xs font-bold uppercase text-slate-500">{t("Purchase request history")}</h3>
                <ul className="space-y-2">{summary?.purchase_requests?.slice(0, 6).map((request) => <li key={request.id} className="flex items-center justify-between gap-3 text-xs"><span>{request.qty} × {request.product_name}{request.needed_by ? ` · ${request.needed_by}` : ""}</span><span className="rounded-md bg-slate-100 px-2 py-1 capitalize">{t(request.status === "approved" ? "Approve" : request.status === "rejected" ? "Reject" : "Pending")}</span></li>)}</ul>
              </div>}
            </section>}

            <section className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => setActiveTab("operations")}
                    className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                      activeTab === "operations"
                        ? "bg-teal-600 text-white shadow-sm"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {role === "kitchen" ? t("Kitchen Order Queue") : role === "waiter" ? t("My Order Statuses") : t("Live Orders & Billing ({count})", { count: summary?.orders.length ?? 0 })}
                  </button>
                  {(role === "owner" || role === "manager") && (
                    <button
                      onClick={() => setActiveTab("payments")}
                      className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                        activeTab === "payments"
                          ? "bg-teal-600 text-white shadow-sm"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                      }`}
                    >
                      {t("Payments & History ({count} pending)", { count: pendingPaymentCount })}
                    </button>
                  )}
                  {(role === "owner" || role === "manager") && <button
                    onClick={() => setActiveTab("inventory")}
                    className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                      activeTab === "inventory"
                        ? "bg-teal-600 text-white shadow-sm"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {t("Stock & Menu ({count})", { count: summary?.products.length ?? 0 })}
                  </button>}
                </div>
                {(role === "owner" || role === "manager") ? (
                  <label className="flex items-center gap-2 text-xs font-medium text-slate-500">{t("Default Method")}
                    <select aria-label={t("Payment method")} value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value as "cash" | "upi")} className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800">
                      <option value="cash">{t("Cash")}</option><option value="upi">{t("UPI")}</option>
                    </select>
                  </label>
                ) : <span className="text-[11px] font-medium capitalize text-slate-400">{t("{role} workspace", { role: roleLabel(role) })}</span>}
              </div>

              {activeTab === "operations" ? (
                <div className="mt-4 space-y-3">
                  {role === "waiter" && (summary?.orders.some((ord) => ord.status === "ready") ?? false) && (
                    <div role="alert" className="rounded-xl border border-teal-300 bg-teal-50 px-4 py-3 text-xs text-teal-950">
                      <p className="font-bold">{t("Ready for Pickup")}</p>
                      <p className="mt-0.5 text-teal-800">
                        {summary?.orders
                          .filter((ord) => ord.status === "ready")
                          .map((ord) => `${ord.reference_label}${ord.items?.length ? ` (${ord.items.map((i) => `${i.qty}× ${i.name}`).join(", ")})` : ""}`)
                          .join(" · ")}
                      </p>
                    </div>
                  )}
                  {(role === "owner" || role === "manager") && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
                        {[
                          { key: "all", label: t("All ({count})", { count: summary?.orders.length ?? 0 }) },
                          { key: "unpaid", label: t("Pending Payment ({count})", { count: activeOrdersCount }) },
                          { key: "paid", label: t("Paid ({count})", { count: paidOrdersCount }) },
                        ].map((tab) => (
                          <button
                            key={tab.key}
                            type="button"
                            onClick={() => setOrderPaymentFilter(tab.key as "all" | "unpaid" | "paid")}
                            className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
                              orderPaymentFilter === tab.key
                                ? "bg-white text-teal-800 shadow-2xs"
                                : "text-slate-600 hover:text-slate-900"
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {summary?.orders
                      .filter((ord) => role !== "kitchen" || ord.status === "new" || ord.status === "preparing")
                      .filter((ord) => {
                        if (role !== "owner" && role !== "manager") return true;
                        if (orderPaymentFilter === "unpaid") return ord.status !== "paid";
                        if (orderPaymentFilter === "paid") return ord.status === "paid";
                        return true;
                      })
                      .map((ord) => {
                        const isPaid = ord.status === "paid";
                        const selectedMethod = orderMethods[ord.id] ?? paymentMethod;
                        const isPaying = Boolean(payingOrderIds[ord.id]);
                        return (
                          <div
                            key={ord.id}
                            className={`flex flex-col justify-between rounded-xl border p-4 transition ${
                              isPaid
                                ? "border-slate-200 bg-slate-50/70"
                                : "border-teal-200 bg-white shadow-2xs"
                            }`}
                          >
                            <div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-base font-extrabold text-slate-900">
                                  {ord.reference_label}
                                </span>
                                <div className="flex items-center gap-1.5">
                                  {(role === "owner" || role === "manager") && (
                                    <span
                                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                        isPaid
                                          ? "bg-teal-100 text-teal-800"
                                          : "bg-amber-100 text-amber-800"
                                      }`}
                                    >
                                      {isPaid ? t("Paid · {method}", { method: t(ord.payment_method === "upi" ? "UPI" : "Cash") }) : t("Unpaid")}
                                    </span>
                                  )}
                                  <span
                                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                                      isPaid
                                        ? "bg-teal-100 text-teal-800"
                                        : ord.status === "ready"
                                        ? "bg-teal-600 text-white"
                                        : "bg-amber-100 text-amber-800"
                                    }`}
                                  >
                                    {t(ord.status === "new" ? "New" : ord.status === "preparing" ? "Preparing" : ord.status === "ready" ? "Ready" : ord.status === "served" ? "Served" : "Paid")}
                                  </span>
                                </div>
                              </div>
                              {ord.items?.length ? <ul className="mt-2 space-y-1 text-sm text-slate-700">{ord.items.map((item, index) => <li key={`${ord.id}-${index}`}>{item.qty} × {item.name}</li>)}</ul> : null}
                              {ord.special_instructions && (
                                <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-1.5 text-xs font-medium text-amber-900">
                                  {t("Note: {note}", { note: ord.special_instructions })}
                                </p>
                              )}
                              {ord.created_by_name && (
                                <p className="mt-1.5 text-[11px] text-slate-500">{t("Placed by {name}", { name: ord.created_by_name })}</p>
                              )}
                              {(role === "owner" || role === "manager") && <p className="mt-2 text-xl font-extrabold text-teal-950">₹{ord.total_amount}</p>}
                              {(role === "owner" || role === "manager") && ord.payment_method && <p className="mt-1 text-xs uppercase text-slate-500">{t("Paid by {method}", { method: t(ord.payment_method === "upi" ? "UPI" : "Cash") })}{ord.paid_at ? ` · ${formatLocalizedDate(ord.paid_at, language)}` : ""}</p>}
                            </div>

                            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                              {!authenticated && ord.is_sample ? (
                                <span className="text-[10px] font-semibold text-slate-400">{t("Sample data")}</span>
                              ) : (
                                <span className="text-[10px] font-semibold capitalize text-teal-600">{t(role === "kitchen" ? "Kitchen status" : role === "waiter" ? "Order status" : "Live order")}</span>
                              )}

                              {role === "kitchen" && ord.status === "new" ? (
                                <button
                                  type="button"
                                  disabled={Boolean(updatingOrderIds[ord.id])}
                                  onClick={() => void handleOrderStatus(ord.id, "preparing")}
                                  className="rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                                >
                                  {updatingOrderIds[ord.id] ? t("Updating...") : t("Preparing")}
                                </button>
                              ) : role === "kitchen" && ord.status === "preparing" ? (
                                <button
                                  type="button"
                                  disabled={Boolean(updatingOrderIds[ord.id])}
                                  onClick={() => void handleOrderStatus(ord.id, "ready")}
                                  className="rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                                >
                                  {updatingOrderIds[ord.id] ? t("Updating...") : t("Ready")}
                                </button>
                              ) : role === "waiter" && ord.status === "ready" ? (
                                <span role="status" className="rounded-lg bg-teal-100 px-3 py-2 text-xs font-bold text-teal-900">{t("Ready for pickup")}</span>
                              ) : (role === "owner" || role === "manager") && !isPaid ? (
                                <div className="flex items-center gap-2">
                                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                                    {(["cash", "upi"] as const).map((method) => (
                                      <button
                                        key={method}
                                        type="button"
                                        disabled={isPaying}
                                        onClick={() => setOrderMethods((prev) => ({ ...prev, [ord.id]: method }))}
                                        className={`rounded-md px-2 py-1 text-[11px] font-bold uppercase transition ${
                                          selectedMethod === method
                                            ? "bg-teal-600 text-white"
                                            : "text-slate-600 hover:text-slate-900"
                                        } disabled:opacity-50`}
                                      >
                                        {t(method === "cash" ? "Cash" : "UPI")}
                                      </button>
                                    ))}
                                  </div>
                                  <button
                                    type="button"
                                    disabled={isPaying}
                                    onClick={() => handleMarkPaid(ord.id, selectedMethod)}
                                    className="rounded-lg bg-teal-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    {isPaying ? t("Recording...") : t("Mark Paid")}
                                  </button>
                                </div>
                              ) : isPaid && (role === "owner" || role === "manager") ? (
                                <span className="text-xs font-bold text-teal-700">{t("✓ Settled")}</span>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                  </div>
                </div>
              ) : activeTab === "payments" && (role === "owner" || role === "manager") ? (
                <PaymentPanel
                  summary={summary}
                  authenticated={authenticated}
                  defaultMethod={paymentMethod}
                  orderMethods={orderMethods}
                  payingOrderIds={payingOrderIds}
                  onSelectOrderMethod={(orderId, method) => setOrderMethods((prev) => ({ ...prev, [orderId]: method }))}
                  onMarkPaid={(orderId, method) => void handleMarkPaid(orderId, method)}
                />
              ) : (
                <div className="mt-4 space-y-2.5">
                  {summary?.products.map((p) => {
                    const qty = Number(p.stock_qty);
                    const thresh = Number(p.low_threshold);
                    const isLow = qty <= thresh;
                    const pct = Math.min(100, Math.round((qty / Math.max(thresh * 3, 1)) * 100));
                    return (
                      <div key={p.id} className="rounded-xl border border-slate-200 p-3.5">
                        <div className="flex items-center justify-between text-xs">
                          <div>
                            <span className="text-sm font-bold text-slate-900">{p.name}</span>
                            <span className="ml-2 text-slate-500">₹{p.unit_price} / {p.unit}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-800">
                              {p.stock_qty} {p.unit}
                            </span>
                            {isLow ? (
                              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-bold text-amber-800">
                                {t("Low Stock")}
                              </span>
                            ) : (
                              <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[10px] font-bold text-teal-800">
                                {t("Healthy")}
                              </span>
                            )}
                          </div>
                        </div>
                        {(role === "owner" || role === "manager") && <>
                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full rounded-full ${isLow ? "bg-amber-500" : "bg-teal-500"}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <div className="mt-3 flex items-center justify-between gap-2">
                          <label className="text-xs text-slate-600">{t("Stock")}
                            <input type="number" min="0" step="0.001" value={stockDrafts[p.id] ?? p.stock_qty} onChange={(event) => setStockDrafts({ ...stockDrafts, [p.id]: event.target.value })} className="ml-2 w-24 rounded-md border border-slate-200 px-2 py-1 text-sm" /> {p.unit}
                          </label>
                          <button onClick={() => void handleStockSave(p.id, p.stock_qty)} className="rounded-lg border border-teal-600 px-3 py-1.5 text-xs font-bold text-teal-800 hover:bg-teal-50">{t("Save stock")}</button>
                        </div>
                        <details className="mt-3 border-t border-slate-100 pt-2">
                          <summary className="cursor-pointer text-xs font-semibold text-teal-800">{t("Configure recipe ingredients")}</summary>
                          <div className="mt-2 space-y-2">
                            {(recipeDrafts[p.id] || []).map((recipe, index) => (
                              <div key={`${p.id}-${index}`} className="flex flex-wrap gap-2">
                                <select aria-label={t("Ingredient {number} for {item}", { number: index + 1, item: p.name })} value={recipe.ingredient_product_id} onChange={(event) => setRecipeDrafts({ ...recipeDrafts, [p.id]: (recipeDrafts[p.id] || []).map((line, lineIndex) => lineIndex === index ? { ...line, ingredient_product_id: event.target.value } : line) })} className="min-w-0 flex-1 rounded-md border border-slate-200 px-2 py-1.5 text-xs">
                                  <option value="">{t("Choose ingredient")}</option>
                                  {summary?.products.filter((ingredient) => ingredient.id !== p.id).map((ingredient) => <option key={ingredient.id} value={ingredient.id}>{ingredient.name} ({ingredient.unit})</option>)}
                                </select>
                                <input aria-label={t("Quantity per {item}", { item: p.name })} type="number" min="0.001" step="0.001" value={recipe.quantity_per_item} onChange={(event) => setRecipeDrafts({ ...recipeDrafts, [p.id]: (recipeDrafts[p.id] || []).map((line, lineIndex) => lineIndex === index ? { ...line, quantity_per_item: event.target.value } : line) })} className="w-24 rounded-md border border-slate-200 px-2 py-1.5 text-xs" />
                                <button type="button" aria-label={t("Remove ingredient")} onClick={() => setRecipeDrafts({ ...recipeDrafts, [p.id]: (recipeDrafts[p.id] || []).filter((_, lineIndex) => lineIndex !== index) })} className="rounded-md border border-slate-200 px-2 text-sm text-slate-600">×</button>
                              </div>
                            ))}
                            <div className="flex justify-between gap-2">
                              <button type="button" onClick={() => setRecipeDrafts({ ...recipeDrafts, [p.id]: [...(recipeDrafts[p.id] || []), { ingredient_product_id: "", quantity_per_item: "1" }] })} className="text-xs font-semibold text-teal-800">{t("Add ingredient")}</button>
                              <button type="button" onClick={() => void handleRecipeSave(p.id)} className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-bold text-white">{t("Save recipe")}</button>
                            </div>
                          </div>
                        </details>
                        </>}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
            {role === "kitchen" && (
              <section className="rounded-2xl border border-teal-200 bg-white shadow-sm">
                <div className="flex items-center gap-2 border-b border-teal-100 bg-teal-600 px-5 py-3.5 text-white">
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z" />
                  </svg>
                  <div>
                    <h2 className="text-sm font-bold tracking-wide">{t("Kitchen Voice Channel")}</h2>
                    <p className="text-[11px] text-teal-100">{t("Say “Table 4 ready” or report stock levels by voice")}</p>
                  </div>
                </div>
                <div className="p-5">
                  <VoiceCommandPanel
                    role={role}
                    channels={activeChannels}
                    channelId={channelId}
                    onChannelChange={setChannelId}
                    authenticated={authenticated}
                    demoMode={user.is_demo}
                    isRecording={isRecording}
                    recordSeconds={recordSeconds}
                    submitting={submitting}
                    voiceState={voiceState}
                    onStartRecording={startRecording}
                    onStopRecording={stopRecording}
                    voiceDiagnostics={voiceDiagnostics}
                    latestAction={latestAction}
                    undoRemainingSec={undoRemainingSec}
                    onUndoAction={(id) => void handleActionDecision(id, "undo")}
                    formatActionSummary={(action) => formatActionSummary(action, t)}
                    voicePresets={VOICE_PRESETS}
                    showVoicePresets={showVoicePresets}
                    onToggleVoicePresets={() => setShowVoicePresets(!showVoicePresets)}
                    customVoiceText={customVoiceText}
                    onCustomVoiceTextChange={setCustomVoiceText}
                    onSubmitPreset={(utterance) => void handleTransmissionSubmit(createSilentWavBlob(), "sample_clip.wav", utterance)}
                    onSubmitCustomText={(text) => {
                      void handleTransmissionSubmit(createSilentWavBlob(), "custom_clip.wav", text);
                      setCustomVoiceText("");
                    }}
                    subtitle={t("Report low stock or mark orders ready by voice")}
                    voiceError={voiceError}
                  />
                </div>
              </section>
            )}
          </div>
        </div>
      </main>

      {/* Consent Gate Modal */}
      {showConsentModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-teal-950/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-teal-100 bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <span className="rounded-full bg-teal-50 px-3 py-1 text-xs font-bold text-teal-800">
              {t("Privacy Gate · {role}", { role: roleLabel(role) })}
              </span>
            </div>

            <h3 className="mt-4 text-lg font-extrabold text-slate-900">
              {t("Push-to-Talk Privacy & Consent")}
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              {t("Yukti listens only after you tap the talk button and stops when you finish speaking. No background listening. Voice clips auto-delete after 24 hours and are never used for AI training or staff scoring.")}
            </p>

            <div className="mt-6 flex justify-end gap-2.5">
              <button
                onClick={() => setShowConsentModal(false)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                {t("Cancel")}
              </button>
              <button
                onClick={handleAcceptConsent}
                className="rounded-xl bg-teal-600 px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-teal-700"
              >
                {t("Accept & Enable Voice")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  deleteTransmission,
  fetchDashboardSummary,
  fetchHealth,
  postActionDecision,
  postConsent,
  postMarkOrderPaid,
  postTransmission,
} from "@/lib/api";
import { ActionRecord, DashboardSummary, HealthResponse, LangCode, RoleKey } from "@/lib/types";

const CHANNELS = [
  { id: "33333333-3333-3333-3333-333333333301", name: "Counter ↔ Kitchen" },
  { id: "33333333-3333-3333-3333-333333333302", name: "Managers & Stock" },
];

const ROLE_DISPLAY_NAMES: Record<RoleKey, string> = {
  owner: "Hasini",
  manager: "Abhiram",
  kitchen: "Rudra",
  waiter: "Ramesh",
};

const VOICE_PRESETS = [
  { tag: "Hindi-Mix Order", utterance: "Table four ki do biryani" },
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

const CONSENT_COPY: Record<LangCode, { title: string; body: string; cta: string }> = {
  en: {
    title: "Push-to-Talk Privacy & Consent",
    body: "Yukti records audio ONLY while you hold the talk button. No background listening. Voice clips auto-delete after 24 hours and are never used for AI training or staff scoring.",
    cta: "Accept & Enable Voice",
  },
  hi: {
    title: "पुश-टू-टॉक गोपनीयता और सहमति",
    body: "Yukti केवल तभी ऑडियो रिकॉर्ड करता है जब आप बटन दबाए रखते हैं। कोई बैकग्राउंड रिकॉर्डिंग नहीं होती। ऑडियो क्लिप 24 घंटे में स्वतः हट जाती हैं।",
    cta: "स्वीकार करें और शुरू करें",
  },
  te: {
    title: "పుష్-టు-టాక్ గోప్యత & సమ్మతి",
    body: "మీరు బటన్ నొక్కి ఉంచినప్పుడు మాత్రమే Yukti ఆడియోను రికార్డ్ చేస్తుంది. బ్యాక్‌గ్రౌండ్ రికార్డింగ్ ఉండదు. ఆడియో క్లిప్‌లు 24 గంటల్లో తొలగించబడతాయి.",
    cta: "అంగీకరించి ప్రారంభించండి",
  },
};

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

function formatActionSummary(action: ActionRecord): { title: string; subtitle: string } {
  const p = action.payload || {};
  if (action.type === "create_order") {
    return {
      title: `New Order · ${String(p.table_label || "Table")}`,
      subtitle: `${String(p.quantity || "1")} × ${String(p.product_name || "Item")} · Total ₹${String(p.total_amount || "0.00")}`,
    };
  }
  if (action.type === "update_order_status") {
    return {
      title: `Order Updated · ${String(p.table_label || "Table")}`,
      subtitle: `Marked as ${String(p.target_status || "ready").toUpperCase()}`,
    };
  }
  if (action.type === "create_purchase_request") {
    return {
      title: `Purchase Request · ${String(p.product_name || "Stock")}`,
      subtitle: `Requesting ${String(p.quantity || "")} ${String(p.unit || "")}${p.needed_by ? ` · Needed ${String(p.needed_by)}` : ""}`,
    };
  }
  if (action.type === "stock_alert") {
    return {
      title: `Low Stock Alert · ${String(p.product_name || "Item")}`,
      subtitle: `Reported remaining: ${String(p.quantity || "Low")} ${String(p.unit || "")}`,
    };
  }
  return {
    title: "Clarification Needed",
    subtitle: String(p.clarification_question || "Please repeat with exact item, quantity, and table."),
  };
}

export default function YuktiWorkspace() {
  const [role, setRole] = useState<RoleKey>("manager");
  const [preferredLang, setPreferredLang] = useState<LangCode>("en");
  const [channelId, setChannelId] = useState<string>(CHANNELS[0].id);
  const [activeTab, setActiveTab] = useState<"operations" | "inventory">("operations");

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const [showConsentModal, setShowConsentModal] = useState<boolean>(false);
  const [consentLang, setConsentLang] = useState<LangCode>("en");
  const [banner, setBanner] = useState<{ kind: "success" | "error" | "warn"; text: string } | null>(null);
  const [latestAction, setLatestAction] = useState<ActionRecord | null>(null);
  const [latestCaptions, setLatestCaptions] = useState<{
    transcript: string;
    translations: { target_language: string; text: string; model: string }[];
  } | null>(null);
  const [nowMs, setNowMs] = useState<number>(Date.now());

  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordSeconds, setRecordSeconds] = useState<number>(0);
  const [customVoiceText, setCustomVoiceText] = useState<string>("");
  const [showVoicePresets, setShowVoicePresets] = useState<boolean>(true);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recognitionRef = useRef<any>(null);
  const liveTranscriptRef = useRef<string>("");
  const skipAudioSubmitRef = useRef<MediaRecorder | null>(null);

  const refreshAll = useCallback(async () => {
    try {
      const [h, d] = await Promise.all([fetchHealth(), fetchDashboardSummary(role)]);
      setHealth(h);
      setSummary(d);
    } catch (e: unknown) {
      setBanner({ kind: "error", text: e instanceof Error ? e.message : "Unable to connect to backend" });
    } finally {
      setLoading(false);
    }
  }, [role]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const handleTransmissionSubmit = useCallback(
    async (audioBlob: Blob, filename: string, simulatedTranscript?: string) => {
      setSubmitting(true);
      setBanner(null);
      try {
        const res = await postTransmission({
          role,
          channelId,
          audioBlob,
          filename,
          simulatedTranscript,
        });
        const act = (res.action as unknown as ActionRecord) || null;
        setLatestAction(act);
        const txObj = res.transmission as { transcript?: string };
        const spoken = txObj?.transcript || simulatedTranscript || "";
        if (spoken || (res.translations && res.translations.length > 0)) {
          setLatestCaptions({
            transcript: spoken,
            translations: res.translations || [],
          });
        }
        if (res.provider_status === "key_not_set" && !simulatedTranscript) {
          setBanner({
            kind: "warn",
            text: "STT API key not set in environment — clip saved safely. Tap any Voice Sample Clip below to test live action extraction.",
          });
        } else if (act?.tier === "Hold") {
          const q = (act.payload?.clarification_question as string) || "Could not resolve details — please repeat.";
          setBanner({ kind: "warn", text: `Held for clarification: ${q}` });
        } else if (act) {
          const info = formatActionSummary(act);
          setBanner({ kind: "success", text: `${info.title} — ${info.subtitle}` });
        }
        await refreshAll();
      } catch (e: unknown) {
        const err = e as Error & { status?: number };
        if (err.status === 403 && err.message.toLowerCase().includes("consent")) {
          setShowConsentModal(true);
          setBanner({ kind: "warn", text: "Please accept the voice recording privacy notice to unlock Push-to-Talk." });
        } else {
          setBanner({ kind: "error", text: err.message || "Voice transmission failed" });
        }
      } finally {
        setSubmitting(false);
      }
    },
    [channelId, refreshAll, role]
  );

  const stopRecording = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recognitionRef.current) {
      const sr = recognitionRef.current;
      recognitionRef.current = null;
      try {
        sr.stop();
      } catch {}
      const rec = mediaRecorderRef.current;
      if (rec && rec.state !== "inactive") {
        skipAudioSubmitRef.current = rec;
        rec.stop();
      }
      setTimeout(() => {
        const captured = liveTranscriptRef.current.trim();
        void handleTransmissionSubmit(
          createSilentWavBlob(),
          "live_voice.wav",
          captured || undefined
        );
      }, 250);
      setIsRecording(false);
      setRecordSeconds(0);
      return;
    }
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== "inactive") {
      rec.stop();
    }
    setIsRecording(false);
    setRecordSeconds(0);
  }, [handleTransmissionSubmit]);

const startRecording = async () => {
  if (isRecording || submitting) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const rec = new MediaRecorder(stream);
    chunksRef.current = [];
    liveTranscriptRef.current = "";
    setLatestCaptions(null);

    // Capture interim speech in the browser so text appears before the uploaded clip is processed.
    const SpeechRec =
      typeof window !== "undefined"
        ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
        : null;

    if (SpeechRec) {
      const sr = new SpeechRec();
      sr.lang = preferredLang === "hi" ? "hi-IN" : preferredLang === "te" ? "te-IN" : "en-IN";
      sr.interimResults = true;
      sr.continuous = true;
      sr.onresult = (event: any) => {
        let combined = "";
        for (let i = 0; i < event.results.length; i++) {
          combined += event.results[i][0].transcript;
        }
        const text = combined.trim();
        liveTranscriptRef.current = text;
        if (text) {
          setLatestCaptions({
            transcript: text,
            translations: getImmediateCaptions(text),
          });
        }
      };
      sr.onerror = (event: any) => {
        console.error("SpeechRecognition error:", event.error, event.message);
        setBanner({ kind: "warn", text: `Browser mic recognition: ${event.error}` });
      };
      try {
        sr.start();
        recognitionRef.current = sr;
      } catch {}
    }

    rec.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunksRef.current.push(ev.data);
    };
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      if (skipAudioSubmitRef.current === rec) {
        skipAudioSubmitRef.current = null;
        return;
      }
      const blob = new Blob(chunksRef.current, { type: rec.mimeType || "audio/webm" });
      const browserCapturedText = liveTranscriptRef.current.trim();
      if (blob.size > 0) {
        await handleTransmissionSubmit(
          blob,
          "ptt_clip.webm",
          (!health || health.providers.wispr_flow === "key_not_set")
            ? browserCapturedText || undefined
            : undefined
        );
      }
    };

    mediaRecorderRef.current = rec;
    rec.start();
    setIsRecording(true);
    setRecordSeconds(0);
    timerRef.current = setInterval(() => {
      setRecordSeconds((prev) => {
        if (prev + 1 >= 60) {
          stopRecording();
          return 0;
        }
        return prev + 1;
      });
    }, 1000);
  } catch {
    setBanner({
      kind: "warn",
      text: "Browser microphone unavailable — tap any Voice Sample Clip below to run the live voice-to-order pipeline.",
    });
  }
};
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
            : `Purchase request ${decision}d by ${role.toUpperCase()}.`,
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

  const handleMarkPaid = async (orderId: string) => {
    try {
      const res = await postMarkOrderPaid(role, orderId);
      setBanner({
        kind: "success",
        text: `Payment recorded · Today's Sales: ₹${res.today_sales_total}`,
      });
      await refreshAll();
    } catch (e: unknown) {
      setBanner({ kind: "error", text: e instanceof Error ? e.message : "Failed to mark paid" });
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

  const undoRemainingSec =
    latestAction?.status === "applied" && latestAction.undo_until
      ? Math.max(0, Math.ceil((new Date(latestAction.undo_until).getTime() - nowMs) / 1000))
      : 0;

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
                  Deccan Spice Kitchen · Sample data
                </span>
              </div>
              <p className="text-xs text-slate-500">Your Business. Your Voice. Your Intelligence.</p>
            </div>
          </div>

          {/* Right Controls: Role Switcher, Language, Live Status */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center rounded-xl border border-teal-200 bg-teal-50/70 p-1">
              {(["owner", "manager", "kitchen", "waiter"] as RoleKey[]).map((r) => (
                <button
                  key={r}
                  onClick={() => {
                    setRole(r);
                    setBanner(null);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition ${
                    role === r
                      ? "bg-teal-600 text-white shadow-sm"
                      : "text-teal-900/75 hover:bg-white/80 hover:text-teal-950"
                  }`}
                >
                  {ROLE_DISPLAY_NAMES[r]} ({r})
                </button>
              ))}
            </div>

            <select
              aria-label="Caption Language"
              value={preferredLang}
              onChange={(e) => setPreferredLang(e.target.value as LangCode)}
              className="rounded-xl border border-teal-200 bg-white px-3 py-2 text-xs font-semibold text-teal-950 shadow-sm focus:border-teal-500 focus:outline-none"
            >
              <option value="en">Language: English</option>
              <option value="hi">भाषा: हिन्दी</option>
              <option value="te">భాష: తెలుగు</option>
            </select>

            <div className="flex items-center gap-2 rounded-xl border border-teal-200 bg-white px-3 py-2 text-xs shadow-sm">
              <span className={`h-2 w-2 rounded-full ${health?.ok ? "bg-teal-500" : "bg-rose-500"}`} />
              <span className="font-semibold text-slate-700">{health?.ok ? "System Online" : "Offline"}</span>
              {health && health.providers.wispr_flow === "key_not_set" && (
                <span className="rounded-md bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800">
                  STT Key not set
                </span>
              )}
            </div>
          </div>
        </div>
      </header>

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
              <span>{banner.text}</span>
            </div>
            <button onClick={() => setBanner(null)} className="ml-4 text-xs font-bold opacity-75 hover:opacity-100">
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Main Content Container */}
      <main className="mx-auto max-w-7xl space-y-6 px-5 py-6">
        {/* Top Metrics Strip */}
        <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <div className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">Today&apos;s Revenue</span>
              <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-800">
                Sample data
              </span>
            </div>
            <div className="mt-2 text-3xl font-extrabold tracking-tight text-teal-950">
              ₹{summary?.today_sales_total ?? "0.00"}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {summary?.today_paid_orders_count ?? 0} settled orders · {summary?.shop_timezone ?? "Asia/Kolkata"}
            </p>
          </div>

          <div className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
            <span className="text-xs font-semibold text-slate-500">Live Kitchen Orders</span>
            <div className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900">{activeOrdersCount}</div>
            <p className="mt-1 text-xs font-medium text-teal-700">Synced via voice &amp; counter</p>
          </div>

          <div className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
            <span className="text-xs font-semibold text-slate-500">Low Stock Items</span>
            <div className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900">{lowStockCount}</div>
            <p className="mt-1 text-xs text-slate-500">Below reorder threshold</p>
          </div>

          <div className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
            <span className="text-xs font-semibold text-slate-500">Pending Approvals</span>
            <div className="mt-2 text-3xl font-extrabold tracking-tight text-teal-700">
              {summary?.pending_approvals.length ?? 0}
            </div>
            <p className="mt-1 text-xs text-slate-500">Manager / Owner sign-off</p>
          </div>
        </section>

        {/* Main Split Workspace */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* LEFT 5 COLUMNS: Voice Walkie-Talkie & Live Action Feed */}
          <div className="space-y-6 lg:col-span-5">
            <section className="overflow-hidden rounded-2xl border border-teal-200/80 bg-white shadow-sm">
              <div className="flex items-center justify-between border-b border-teal-100 bg-teal-600 px-5 py-3.5 text-white">
                <div>
                  <h2 className="text-sm font-bold tracking-wide">Voice Command Channel</h2>
                  <p className="text-[11px] text-teal-100">
                    Signed in as <span className="font-bold uppercase">{role}</span>
                  </p>
                </div>
                <select
                  value={channelId}
                  onChange={(e) => setChannelId(e.target.value)}
                  className="rounded-lg border border-teal-400 bg-teal-700 px-2.5 py-1.5 text-xs font-semibold text-white focus:outline-none"
                >
                  {CHANNELS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="p-6">
                <div className="flex flex-col items-center rounded-2xl border border-teal-100 bg-gradient-to-b from-teal-50/80 to-white p-6 text-center">
                  <div className="mb-4 flex h-8 items-center justify-center gap-1.5">
                    {[1, 2, 3, 2, 1, 3, 2].map((bar, idx) => (
                      <span
                        key={idx}
                        className={`w-1.5 rounded-full transition-all ${
                          isRecording ? `h-7 bg-teal-600 animate-wave-${bar}` : "h-2.5 bg-teal-200"
                        }`}
                      />
                    ))}
                  </div>

                  <button
                    type="button"
                    disabled={submitting}
                    onPointerDown={startRecording}
                    onPointerUp={stopRecording}
                    onPointerCancel={stopRecording}
                    className={`group relative flex h-24 w-24 select-none flex-col items-center justify-center rounded-full font-bold text-white shadow-lg transition-all ${
                      isRecording
                        ? "scale-105 bg-teal-700 ring-8 ring-teal-200"
                        : "bg-teal-600 shadow-teal-200 hover:bg-teal-700 active:scale-95"
                    } disabled:opacity-50`}
                  >
                    <svg className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z" />
                    </svg>
                  </button>

                  <p className="mt-3 text-sm font-bold text-teal-950">
                    {isRecording ? `Listening... ${recordSeconds}s / 60s` : "Hold to Speak"}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {isRecording
                      ? "Release button to transcribe & execute"
                      : "Speak naturally in English, Hindi, or Telugu"}
                  </p>
                </div>

                {latestCaptions && (
                  <div className="mt-4 rounded-xl border border-teal-200 bg-white p-4 shadow-2xs">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-teal-900 px-1.5 py-0.5 text-[10px] font-extrabold tracking-wider text-white">
                          CC
                        </span>
                        <span className="text-xs font-bold text-slate-800">
                          Live Closed Captions
                        </span>
                      </div>
                      <div className="flex gap-1">
                        {(["en", "hi", "te"] as LangCode[]).map((code) => (
                          <button
                            key={code}
                            type="button"
                            onClick={() => setPreferredLang(code)}
                            className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase transition ${
                              preferredLang === code
                                ? "bg-teal-600 text-white"
                                : "bg-teal-50 text-teal-800 hover:bg-teal-100"
                            }`}
                          >
                            {code}
                          </button>
                        ))}
                      </div>
                    </div>

                    <p className="mt-2 text-xs text-slate-500">
                      Spoken:{" "}
                      <span className="font-semibold text-slate-800">
                        &ldquo;{latestCaptions.transcript || "(Audio recorded — STT key not set)"}&rdquo;
                      </span>
                    </p>

                    <p className="mt-1.5 rounded-lg bg-teal-50 px-3 py-2 text-sm font-bold text-teal-950">
                      {latestCaptions.translations.find((t) => t.target_language === preferredLang)?.text ||
                        latestCaptions.transcript ||
                        "Waiting for live speech transcript..."}
                    </p>
                  </div>
                )}

                {latestAction && (
                  <div className="mt-4 rounded-xl border border-teal-200 bg-teal-50/80 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <span className="rounded-md bg-teal-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                          {latestAction.tier} · {latestAction.status}
                        </span>
                        <p className="mt-1.5 text-sm font-bold text-teal-950">
                          {formatActionSummary(latestAction).title}
                        </p>
                        <p className="text-xs text-teal-800">{formatActionSummary(latestAction).subtitle}</p>
                      </div>

                      {undoRemainingSec > 0 && (
                        <button
                          type="button"
                          onClick={() => handleActionDecision(latestAction.id, "undo")}
                          className="shrink-0 rounded-lg border border-teal-600 bg-white px-3 py-1.5 text-xs font-bold text-teal-700 shadow-sm hover:bg-teal-600 hover:text-white"
                        >
                          Undo ({undoRemainingSec}s)
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="mt-5 border-t border-slate-100 pt-4">
                  <button
                    type="button"
                    onClick={() => setShowVoicePresets(!showVoicePresets)}
                    className="flex w-full items-center justify-between text-left text-xs font-semibold text-slate-500 hover:text-teal-700"
                  >
                    <span>Voice Sample Clips (No-Mic / Zero-Key Mode)</span>
                    <span>{showVoicePresets ? "Hide" : "Show"}</span>
                  </button>

                  {showVoicePresets && (
                    <div className="mt-3 space-y-2">
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {VOICE_PRESETS.map((clip) => (
                          <button
                            key={clip.utterance}
                            type="button"
                            disabled={submitting}
                            onClick={() =>
                              handleTransmissionSubmit(createSilentWavBlob(), "sample_clip.wav", clip.utterance)
                            }
                            className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-2 text-left transition hover:border-teal-400 hover:bg-teal-50/40 disabled:opacity-50"
                          >
                            <div className="min-w-0 pr-2">
                              <span className="block text-[10px] font-bold uppercase tracking-wider text-teal-700">
                                {clip.tag}
                              </span>
                              <span className="block truncate text-xs font-medium text-slate-800">
                                &ldquo;{clip.utterance}&rdquo;
                              </span>
                            </div>
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-teal-100 text-teal-800">
                              ▶
                            </span>
                          </button>
                        ))}
                      </div>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!customVoiceText.trim()) return;
                          handleTransmissionSubmit(createSilentWavBlob(), "custom_clip.wav", customVoiceText);
                          setCustomVoiceText("");
                        }}
                        className="flex gap-2 pt-1"
                      >
                        <input
                          type="text"
                          value={customVoiceText}
                          onChange={(e) => setCustomVoiceText(e.target.value)}
                          placeholder="Speak or send custom command (e.g., Table 5 four biryani)..."
                          className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs focus:border-teal-500 focus:bg-white focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={submitting || !customVoiceText.trim()}
                          className="rounded-xl bg-teal-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-teal-700 disabled:opacity-40"
                        >
                          Send
                        </button>
                      </form>
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* Live Transmission Feed & Multilingual Captions */}
            <section className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Team Voice Feed</h2>
                  <p className="text-xs text-slate-500">Original speech + live translated captions</p>
                </div>
                <button
                  onClick={refreshAll}
                  className="rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800 hover:bg-teal-100"
                >
                  Refresh
                </button>
              </div>

              <div className="mt-4 space-y-3">
                {loading ? (
                  <p className="text-xs text-slate-400">Loading voice feed...</p>
                ) : !summary?.recent_transmissions.length ? (
                  <div className="rounded-xl border border-dashed border-teal-200 bg-teal-50/40 p-5 text-center text-xs text-slate-500">
                    No voice clips recorded yet. Hold the teal mic button or play a sample clip above.
                  </div>
                ) : (
                  summary.recent_transmissions.map((tx) => {
                    const preferred = tx.translations?.find((t) => t.target_language === preferredLang);
                    return (
                      <div key={tx.id} className="rounded-xl border border-slate-200/90 bg-white p-3.5 shadow-2xs">
                        <div className="flex items-center justify-between text-xs">
                          <div className="flex items-center gap-2">
                            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-teal-100 text-[11px] font-bold text-teal-800">
                              {(tx.sender_name || "S")[0]}
                            </span>
                            <span className="font-bold text-slate-800">{tx.sender_name || "Staff"}</span>
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                              {tx.provider_used}
                            </span>
                          </div>
                          {role === "owner" && (
                            <button
                              onClick={() => handleDeleteTx(tx.id)}
                              className="text-[11px] font-semibold text-slate-400 hover:text-rose-600"
                            >
                              Delete
                            </button>
                          )}
                        </div>

                        <p className="mt-2 text-sm font-semibold text-slate-900">
                          {tx.transcript || "(Audio stored — STT key not set)"}
                        </p>

                        {preferred && (
                          <div className="mt-2 flex items-center gap-2 rounded-lg bg-teal-50/80 px-2.5 py-1.5 text-xs text-teal-950">
                            <span className="shrink-0 rounded bg-white px-1.5 py-0.5 text-[10px] font-bold text-teal-800 shadow-2xs">
                              {preferredLang.toUpperCase()} Caption
                            </span>
                            <span>{preferred.text}</span>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          </div>

          {/* RIGHT 7 COLUMNS: Orders, Approvals & Stock */}
          <div className="space-y-6 lg:col-span-7">
            <section className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Purchase Approvals (Red-Tier Guardrail)</h2>
                  <p className="text-xs text-slate-500">
                    Protected by server RBAC — only Manager or Owner can approve
                  </p>
                </div>
                <span className="rounded-full bg-teal-50 px-2.5 py-1 text-xs font-bold text-teal-800">
                  {summary?.pending_approvals.length ?? 0} Pending
                </span>
              </div>

              <div className="mt-3 space-y-2.5">
                {!summary?.pending_approvals.length ? (
                  <p className="rounded-xl bg-slate-50 px-4 py-3 text-xs text-slate-500">
                    All purchase requests are clear. Try the &ldquo;Stock &amp; Purchase&rdquo; clip to raise one by voice.
                  </p>
                ) : (
                  summary.pending_approvals.map((act) => (
                    <div
                      key={act.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50/40 p-3.5"
                    >
                      <div>
                        <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-800">
                          Needs Sign-Off
                        </span>
                        <p className="mt-1 text-sm font-bold text-slate-900">
                          {String(act.payload.quantity ?? "")} {String(act.payload.unit ?? "")}{" "}
                          {String(act.payload.product_name ?? "")}
                        </p>
                        <p className="text-xs text-slate-600">
                          Needed by: {String(act.payload.needed_by ?? "Next delivery")}
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => handleActionDecision(act.id, "approve")}
                          className="rounded-xl bg-teal-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-teal-700"
                        >
                          Approve
                        </button>
                        <button
                          onClick={() => handleActionDecision(act.id, "reject")}
                          className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>

            <section className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                <div className="flex gap-2">
                  <button
                    onClick={() => setActiveTab("operations")}
                    className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                      activeTab === "operations"
                        ? "bg-teal-600 text-white shadow-sm"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    Live Orders &amp; Billing ({summary?.orders.length ?? 0})
                  </button>
                  <button
                    onClick={() => setActiveTab("inventory")}
                    className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                      activeTab === "inventory"
                        ? "bg-teal-600 text-white shadow-sm"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    Stock &amp; Menu ({summary?.products.length ?? 0})
                  </button>
                </div>
                <span className="text-[11px] font-medium text-slate-400">
                  Idempotent settlement · Decimal precision
                </span>
              </div>

              {activeTab === "operations" ? (
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {summary?.orders.map((ord) => {
                    const isPaid = ord.status === "paid";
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
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                                isPaid
                                  ? "bg-teal-100 text-teal-800"
                                  : ord.status === "ready"
                                  ? "bg-teal-600 text-white"
                                  : "bg-amber-100 text-amber-800"
                              }`}
                            >
                              {ord.status}
                            </span>
                          </div>
                          <p className="mt-2 text-xl font-extrabold text-teal-950">
                            ₹{ord.total_amount}
                          </p>
                        </div>

                        <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                          {ord.is_sample ? (
                            <span className="text-[10px] font-semibold text-slate-400">Sample data</span>
                          ) : (
                            <span className="text-[10px] font-semibold text-teal-600">Voice created</span>
                          )}

                          {!isPaid ? (
                            <button
                              onClick={() => handleMarkPaid(ord.id)}
                              className="rounded-lg bg-teal-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-teal-700"
                            >
                              Mark Paid
                            </button>
                          ) : (
                            <span className="text-xs font-bold text-teal-700">✓ Settled</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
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
                                Low Stock
                              </span>
                            ) : (
                              <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[10px] font-bold text-teal-800">
                                Healthy
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full rounded-full ${isLow ? "bg-amber-500" : "bg-teal-500"}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      </main>

      {/* Consent Gate Modal */}
      {showConsentModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-teal-950/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-teal-100 bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <span className="rounded-full bg-teal-50 px-3 py-1 text-xs font-bold text-teal-800">
                Privacy Gate · {role.toUpperCase()}
              </span>
              <div className="flex gap-1">
                {(["en", "hi", "te"] as LangCode[]).map((l) => (
                  <button
                    key={l}
                    onClick={() => setConsentLang(l)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-bold uppercase ${
                      consentLang === l ? "bg-teal-600 text-white" : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {l}
                  </button>
                ))}
              </div>
            </div>

            <h3 className="mt-4 text-lg font-extrabold text-slate-900">
              {CONSENT_COPY[consentLang].title}
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              {CONSENT_COPY[consentLang].body}
            </p>

            <div className="mt-6 flex justify-end gap-2.5">
              <button
                onClick={() => setShowConsentModal(false)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={handleAcceptConsent}
                className="rounded-xl bg-teal-600 px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-teal-700"
              >
                {CONSENT_COPY[consentLang].cta}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
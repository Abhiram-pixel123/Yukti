"use client";

import React from "react";
import type { ActionRecord, RoleKey, VoiceDiagnostics } from "@/lib/types";
import { renderUiMessage, useI18n, type TranslationKey, type UiMessage } from "@/lib/i18n";

type VoiceCommandPanelProps = {
  role: RoleKey;
  channels: { id: string; name: string }[];
  channelId: string;
  onChannelChange: (id: string) => void;
  authenticated: boolean;
  demoMode?: boolean;
  isRecording: boolean;
  recordSeconds: number;
  submitting: boolean;
  voiceState: "idle" | "listening" | "processing" | "created" | "clarification";
  onStartRecording: () => void;
  onStopRecording: () => void;
  voiceDiagnostics: VoiceDiagnostics | null;
  latestAction: ActionRecord | null;
  undoRemainingSec: number;
  onUndoAction: (actionId: string) => void;
  formatActionSummary: (action: ActionRecord) => { title: string; subtitle: string };
  voicePresets: { tag: TranslationKey; utterance: string }[];
  showVoicePresets: boolean;
  onToggleVoicePresets: () => void;
  customVoiceText: string;
  onCustomVoiceTextChange: (text: string) => void;
  onSubmitPreset: (utterance: string) => void;
  onSubmitCustomText: (text: string) => void;
  subtitle?: string;
  /** Inline voice/mic error or status message */
  voiceError?: string | UiMessage | null;
};

export function VoiceCommandPanel({
  role,
  channels,
  channelId,
  onChannelChange,
  authenticated,
  demoMode = false,
  isRecording,
  recordSeconds,
  submitting,
  voiceState,
  onStartRecording,
  onStopRecording,
  voiceDiagnostics,
  latestAction,
  undoRemainingSec,
  onUndoAction,
  formatActionSummary,
  voicePresets,
  showVoicePresets,
  onToggleVoicePresets,
  customVoiceText,
  onCustomVoiceTextChange,
  onSubmitPreset,
  onSubmitCustomText,
  subtitle,
  voiceError = null,
}: VoiceCommandPanelProps) {
  const { t } = useI18n();
  const roleLabels: Record<RoleKey, "Owner" | "Manager" | "Kitchen" | "Waiter"> = {
    owner: "Owner",
    manager: "Manager",
    kitchen: "Kitchen",
    waiter: "Waiter",
  };
  const roleLabel = t(roleLabels[role]);
  const handleMicrophoneClick = () => {
    if (submitting) return;
    if (isRecording || voiceState === "listening") onStopRecording();
    else onStartRecording();
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-teal-200/80 bg-white shadow-sm">
      {/* Panel header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-teal-100 bg-teal-600 px-5 py-3.5 text-white">
        <div>
          <h2 className="text-sm font-bold tracking-wide">{t("Voice Command Channel")}</h2>
          <p className="text-[11px] text-teal-100">
            {t("Signed in as")} <span className="font-bold uppercase">{roleLabel}</span>
            {subtitle ? ` · ${subtitle}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {channels.length > 0 && (
            <select
              aria-label={t("Voice channel")}
              value={channelId}
              onChange={(e) => onChannelChange(e.target.value)}
              className="rounded-lg border border-teal-400 bg-teal-700 px-2.5 py-1.5 text-xs font-semibold text-white focus:outline-none"
            >
              {channels.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name === "Counter ↔ Kitchen" || c.name === "Managers & Stock"
                    ? t(c.name)
                    : c.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      <div className="p-6">
        {/* PTT button + waveform */}
        <div className="flex flex-col items-center rounded-2xl border border-teal-100 bg-gradient-to-b from-teal-50/80 to-white p-6 text-center">
          <div className="mb-4 flex h-8 items-center justify-center gap-1.5">
            {[1, 2, 3, 2, 1, 3, 2].map((bar, idx) => (
              <span
                key={idx}
                className={`w-1.5 rounded-full transition-all ${
                  isRecording || voiceState === "listening" ? "h-7 bg-rose-500 animate-pulse" : submitting ? "h-4 bg-teal-500 animate-pulse" : "h-2.5 bg-teal-200"
                }`}
                style={isRecording || voiceState === "listening" || submitting ? { animationDelay: `${idx * 80}ms` } : undefined}
              />
            ))}
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={handleMicrophoneClick}
            aria-label={t(isRecording || voiceState === "listening" ? "Stop recording" : "Start voice recording")}
            className={`group relative flex h-24 w-24 select-none flex-col items-center justify-center rounded-full font-bold text-white shadow-lg transition-all ${
              isRecording || voiceState === "listening"
                ? "scale-105 bg-rose-600 ring-8 ring-rose-200 hover:bg-rose-700"
                : "bg-teal-600 shadow-teal-200 hover:bg-teal-700 active:scale-95"
            } disabled:opacity-50`}
          >
            {isRecording || voiceState === "listening" ? (
              <svg className="h-8 w-8" fill="currentColor" viewBox="0 0 24 24">
                <rect x="7" y="7" width="10" height="10" rx="2" />
              </svg>
            ) : (
              <svg className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z"
                />
              </svg>
            )}
          </button>

          <p className="mt-3 text-sm font-bold text-teal-950">
            {submitting
              ? t("Processing speech and order…")
              : isRecording
              ? t("Listening… {seconds}s / 60s", { seconds: recordSeconds })
              : voiceState === "listening"
              ? t("Connecting to microphone…")
              : voiceState === "created"
              ? t("Order Created")
              : voiceState === "clarification"
              ? t("Clarification needed")
              : t("Tap to Speak")}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            {submitting
              ? t("Running local Whisper and extracting the order")
              : isRecording
              ? t("Speak naturally; recording stops after a short silence")
              : voiceState === "listening"
              ? t("Waiting for microphone access")
              : voiceState === "created"
              ? t("Your order has been sent to the kitchen")
              : voiceState === "clarification"
              ? t("Please repeat or clarify the item and quantity")
              : t("English · Telugu · Hindi")}
          </p>
        </div>

        {/* Recording / Transcribing status indicator */}
        {(isRecording || voiceState === "listening" || submitting) && (
          <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-teal-200 bg-teal-50/70 px-3.5 py-2.5 text-xs font-semibold text-teal-900">
            <span className={`h-2.5 w-2.5 rounded-full ${isRecording || voiceState === "listening" ? "bg-rose-600 animate-ping" : "bg-teal-600 animate-pulse"}`} />
            <span>
              {isRecording
                ? t("Listening to microphone audio… Yukti will submit after you finish speaking.")
                : voiceState === "listening"
                ? t("Waiting for microphone permission…")
                : t("Transcribing with local Whisper and extracting order details…")}
            </span>
          </div>
        )}

        {/* Inline voice error / warning */}
        {voiceError && (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900">
            <span className="font-bold">{t("Voice notice:")}</span>{" "}
            {typeof voiceError === "string" ? voiceError : renderUiMessage(voiceError, t)}
          </div>
        )}

        {voiceDiagnostics && (
          <section aria-label={t("Voice request diagnostics")} className="mt-4 rounded-xl border border-sky-200 bg-sky-50/60 p-4">
            <h3 className="text-xs font-bold uppercase tracking-wide text-sky-950">{t("Voice request diagnostics")}</h3>
            <dl className="mt-2 grid grid-cols-2 gap-2 text-xs">
              <div>
                <dt className="font-semibold text-slate-500">{t("Selected language")}</dt>
                <dd className="font-bold text-slate-900">
                  {t(({ en: "English", hi: "Hindi", te: "Telugu", auto: "Auto" } as const)[voiceDiagnostics.selected_language])}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-slate-500">{t("Whisper language")}</dt>
                <dd className="font-bold text-slate-900">{voiceDiagnostics.detected_language || t("Unknown")}</dd>
              </div>
            </dl>

            <div className="mt-3">
              <p className="text-[11px] font-bold text-slate-600">{t("Raw Whisper transcript · original language")}</p>
              <p dir="auto" className="mt-1 whitespace-pre-wrap rounded-lg border border-sky-100 bg-white px-3 py-2 text-sm text-slate-900">
                {voiceDiagnostics.raw_transcript || t("(No transcript returned)")}
              </p>
            </div>

            <div className="mt-3">
              <p className="text-[11px] font-bold text-slate-600">{t("Extracted order")}</p>
              <p className="mt-1 text-xs text-slate-800">
                {t("Table:")} <span className="font-semibold">{voiceDiagnostics.table_label || t("Not identified")}</span>
              </p>
              {voiceDiagnostics.extracted_items.length ? (
                <ul className="mt-1 space-y-1 text-xs text-slate-800">
                  {voiceDiagnostics.extracted_items.map((item, index) => (
                    <li key={`${item.dish_name}-${index}`} className="flex justify-between gap-3">
                      <span>{item.dish_name}</span>
                      <span className="shrink-0 font-semibold">
                        {item.quantity || t("Quantity not identified")}{item.unit ? ` ${item.unit}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-xs text-slate-500">{t("No dish or item was extracted.")}</p>
              )}
            </div>

            <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
              <div>
                <p className="font-bold text-emerald-800">{t("Menu matches")}</p>
                {voiceDiagnostics.menu_matches.length ? (
                  <ul className="mt-1 space-y-1 text-slate-800">
                    {voiceDiagnostics.menu_matches.map((match, index) => (
                      <li key={`${match.dish_name}-${index}`}>{match.dish_name} → {match.menu_name}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-slate-500">{t("None")}</p>
                )}
              </div>
              <div>
                <p className="font-bold text-rose-800">{t("Unmatched items")}</p>
                {voiceDiagnostics.unmatched_items.length ? (
                  <ul className="mt-1 space-y-1 text-slate-800">
                    {voiceDiagnostics.unmatched_items.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}
                  </ul>
                ) : (
                  <p className="mt-1 text-slate-500">{t("None")}</p>
                )}
              </div>
            </div>
            {voiceDiagnostics.clarification_question && (
              <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-950">
                {t("Parser clarification: {question}", { question: voiceDiagnostics.clarification_question })}
              </p>
            )}
          </section>
        )}

        {/* Latest action result */}
        {latestAction && (
          <div className="mt-4 rounded-xl border border-teal-200 bg-teal-50/80 p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="rounded-md bg-teal-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                  {t(({ Green: "Green", Amber: "Amber", Red: "Red", Hold: "Hold" } as const)[latestAction.tier])} · {t(({
                    applied: "Applied",
                    pending: "Pending",
                    approved: "Approved",
                    rejected: "Rejected",
                    undone: "Undone",
                    held: "Held",
                  } as const)[latestAction.status])}
                </span>
                <p className="mt-1.5 text-sm font-bold text-teal-950">
                  {formatActionSummary(latestAction).title}
                </p>
                <p className="text-xs text-teal-800">{formatActionSummary(latestAction).subtitle}</p>
              </div>

              {undoRemainingSec > 0 && (
                <button
                  type="button"
                  onClick={() => onUndoAction(latestAction.id)}
                  className="shrink-0 rounded-lg border border-teal-600 bg-white px-3 py-1.5 text-xs font-bold text-teal-700 shadow-sm hover:bg-teal-600 hover:text-white"
                >
                  {t("Undo ({seconds}s)", { seconds: undoRemainingSec })}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Voice presets (demo / no-mic fallback) */}
        {(!authenticated || demoMode) && (
          <div className="mt-5 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={onToggleVoicePresets}
              className="flex w-full items-center justify-between text-left text-xs font-semibold text-slate-500 hover:text-teal-700"
            >
              <span>{t("Voice Sample Clips (No-Mic Fallback)")}</span>
              <span>{t(showVoicePresets ? "Hide" : "Show")}</span>
            </button>

            {showVoicePresets && (
              <div className="mt-3 space-y-2">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {voicePresets.map((clip) => (
                    <button
                      key={clip.utterance}
                      type="button"
                      disabled={submitting}
                      onClick={() => onSubmitPreset(clip.utterance)}
                      className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-2 text-left transition hover:border-teal-400 hover:bg-teal-50/40 disabled:opacity-50"
                    >
                      <div className="min-w-0 pr-2">
                        <span className="block text-[10px] font-bold uppercase tracking-wider text-teal-700">
                          {t(clip.tag)}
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
                    onSubmitCustomText(customVoiceText);
                  }}
                  className="flex gap-2 pt-1"
                >
                  <input
                    type="text"
                    value={customVoiceText}
                    onChange={(e) => onCustomVoiceTextChange(e.target.value)}
                    placeholder={t("Custom command (e.g. Table 5 four biryani, no onion)…")}
                    className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs focus:border-teal-500 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={submitting || !customVoiceText.trim()}
                    className="rounded-xl bg-teal-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-teal-700 disabled:opacity-40"
                  >
                    {t("Send")}
                  </button>
                </form>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

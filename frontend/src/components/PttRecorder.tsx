"use client";

/**
 * PttRecorder — Self-contained Push-to-Talk recorder.
 *
 * Hierarchy: VoiceCommandPanel (page.tsx) is the primary PTT surface.
 * PttRecorder is an embeddable alternative for contexts where the full
 * dashboard state is unavailable (e.g. a standalone kiosk page).
 *
 * Features:
 *  - MediaRecorder for audio capture (webm/wav)
 *  - Web Speech API for instant browser-side interim captions
 *  - Uploads via POST /transmissions (browser transcript as fallback when no STT key)
 *  - Consent error handled with a clear message
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { postTransmission } from "../lib/api";
import type { LangCode, RoleKey } from "../lib/types";

type PttRecorderProps = {
  channelId: string;
  role: RoleKey;
  preferredLang?: LangCode;
  /** Called after a successful transmission with the transcript */
  onTransmitted?: (transcript: string) => void;
};

export function PttRecorder({
  channelId,
  role,
  preferredLang = "en",
  onTransmitted,
}: PttRecorderProps) {
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recognitionRef = useRef<any>(null);
  const chunksRef = useRef<Blob[]>([]);
  const liveTranscriptRef = useRef<string>("");

  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [busy, setBusy] = useState(false);
  const [liveText, setLiveText] = useState<string>("");
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  // Cleanup on unmount
  useEffect(() => () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    if (recognitionRef.current) {
      try { recognitionRef.current.stop(); } catch { /* noop */ }
    }
    if (timerRef.current) clearInterval(timerRef.current);
  }, []);

  const stopRecording = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setSeconds(0);
    if (recognitionRef.current) {
      try { recognitionRef.current.stop(); } catch { /* noop */ }
      recognitionRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
    setRecording(false);
  }, []);

  const startRecording = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setResult({ ok: false, text: "Audio recording is not supported by this browser." });
      return;
    }
    setResult(null);
    setLiveText("");
    liveTranscriptRef.current = "";

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];

      // Start browser speech recognition for instant captions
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
          setLiveText(text);
        };
        sr.onend = () => {
          if (recorderRef.current && recorderRef.current.state !== "inactive") {
            recorderRef.current.stop();
          }
        };
        sr.onerror = (event: any) => {
          if (event.error !== "no-speech") {
            setResult({ ok: false, text: `Mic recognition error: ${event.error}` });
          }
        };
        try {
          sr.start();
          recognitionRef.current = sr;
        } catch { /* SpeechRecognition unavailable; audio-only fallback */ }
      }

      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const audio = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        if (!audio.size) {
          setResult({ ok: false, text: "No audio captured — please try again." });
          return;
        }

        setBusy(true);
        try {
          const browserCapturedText = liveTranscriptRef.current.trim();
          const res = await postTransmission({
            role,
            channelId,
            audioBlob: audio,
            filename: "ptt_clip.webm",
            // Pass the browser transcript as fallback — the server uses it only
            // if no STT API keys are configured.
            browserTranscript: browserCapturedText || undefined,
          });
          const transcript =
            (res.transmission?.transcript as string) ||
            browserCapturedText ||
            "Voice update sent.";
          setResult({ ok: true, text: transcript });
          setLiveText("");
          onTransmitted?.(transcript);
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Could not send voice update.";
          if (msg.toLowerCase().includes("consent")) {
            setResult({
              ok: false,
              text: "⚠ Please accept voice recording consent before using Push-to-Talk.",
            });
          } else {
            setResult({ ok: false, text: msg });
          }
        } finally {
          setBusy(false);
        }
      };

      recorder.start();
      setRecording(true);
      setSeconds(0);
      timerRef.current = setInterval(() => {
        setSeconds((s) => {
          if (s + 1 >= 60) {
            stopRecording();
            return 0;
          }
          return s + 1;
        });
      }, 1000);
    } catch (err) {
      setResult({
        ok: false,
        text: err instanceof Error ? err.message : "Could not access the microphone.",
      });
      streamRef.current?.getTracks().forEach((t) => t.stop());
    }
  }, [channelId, onTransmitted, preferredLang, role, stopRecording]);

  return (
    <div className="rounded-2xl border border-teal-200 bg-white p-5 shadow-sm">
      <div className="mb-4 text-center">
        {/* Waveform animation */}
        <div className="mb-3 flex h-7 items-center justify-center gap-1">
          {[2, 3, 2, 4, 2, 3, 2].map((h, i) => (
            <span
              key={i}
              className={`w-1.5 rounded-full transition-all duration-150 ${
                recording
                  ? `bg-teal-500 animate-pulse`
                  : "h-2 bg-teal-200"
              }`}
              style={recording ? { height: `${h * 5}px` } : undefined}
            />
          ))}
        </div>

        <button
          type="button"
          disabled={busy}
          onPointerDown={() => void startRecording()}
          onPointerUp={stopRecording}
          onPointerCancel={stopRecording}
          aria-pressed={recording}
          className={`mx-auto flex h-20 w-20 select-none items-center justify-center rounded-full font-bold text-white shadow-lg transition-all ${
            recording
              ? "scale-105 bg-teal-700 ring-8 ring-teal-200"
              : "bg-teal-600 hover:bg-teal-700 active:scale-95"
          } disabled:opacity-50`}
        >
          <svg className="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z"
            />
          </svg>
        </button>

        <p className="mt-2 text-sm font-bold text-teal-950">
          {busy
            ? "Processing…"
            : recording
            ? `Recording ${seconds}s — release to send`
            : "Hold to Speak"}
        </p>
        <p className="mt-0.5 text-xs text-slate-500">
          {recording
            ? "Release to transcribe & execute"
            : "English · Telugu · Hindi"}
        </p>
      </div>

      {/* Live interim caption */}
      {liveText && (
        <p className="rounded-lg bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-900">
          <span className="mr-1 rounded bg-teal-700 px-1 py-0.5 text-[10px] font-bold text-white">LIVE</span>
          {liveText}
        </p>
      )}

      {/* Result */}
      {result && (
        <div
          role={result.ok ? "status" : "alert"}
          className={`mt-3 rounded-lg border px-3 py-2 text-xs font-medium ${
            result.ok
              ? "border-teal-200 bg-teal-50 text-teal-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          {result.text}
        </div>
      )}
    </div>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { postTransmission } from "../lib/api";
import type { RoleKey } from "../lib/types";

type PttRecorderProps = {
  channelId: string;
  role: RoleKey;
};

export function PttRecorder({ channelId, role }: PttRecorderProps) {
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () => () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
    },
    [],
  );

  async function startRecording() {
    setError(null);
    setMessage(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Audio recording is not supported by this browser.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        setRecording(false);
        const audio = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        if (!audio.size) {
          setError("No audio was captured. Please try again.");
          return;
        }

        setBusy(true);
        try {
          const result = await postTransmission({
            role,
            channelId,
            audioBlob: audio,
            filename: "voice-update.webm",
          });
          const transcript = result.transmission.transcript;
          setMessage(typeof transcript === "string" && transcript ? transcript : "Voice update uploaded.");
        } catch (requestError) {
          setError(requestError instanceof Error ? requestError.message : "Could not upload the voice update.");
        } finally {
          setBusy(false);
        }
      };
      recorder.start();
      setRecording(true);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not access the microphone.");
      streamRef.current?.getTracks().forEach((track) => track.stop());
    }
  }

  function stopRecording() {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  }

  return (
    <section className="recorder">
      <div>
        <p className="eyebrow">Push to talk</p>
        <h2>Send a voice update</h2>
        <p className="muted">Hold the button by starting and stopping a short recording.</p>
        {message ? <p role="status">{message}</p> : null}
        {error ? <p className="error" role="alert">{error}</p> : null}
      </div>
      <button
        aria-pressed={recording}
        className={`record-button${recording ? " recording" : ""}`}
        disabled={busy}
        onClick={recording ? stopRecording : () => void startRecording()}
        type="button"
      >
        {busy ? "Uploading…" : recording ? "Stop and send" : "Start recording"}
      </button>
    </section>
  );
}

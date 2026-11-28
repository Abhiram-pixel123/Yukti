"use client";

import { useState } from "react";
import { postConsent } from "../lib/api";
import type { RoleKey } from "../lib/types";

type ConsentModalProps = {
  role: RoleKey;
  onAccepted: () => void;
};

export function ConsentModal({ role, onAccepted }: ConsentModalProps) {
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submitConsent() {
    setBusy(true);
    setError(null);
    try {
      await postConsent(role);
      onAccepted();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not save your consent.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation">
      <section aria-labelledby="consent-title" aria-modal="true" className="modal" role="dialog">
        <p className="eyebrow">Before you continue</p>
        <h2 id="consent-title">Voice recording consent</h2>
        <p className="muted">
          Yukti records short voice updates for transcription and team coordination. Audio clips are
          stored temporarily and expire after 24 hours.
        </p>
        <label className="consent-check">
          <input checked={checked} onChange={(event) => setChecked(event.target.checked)} type="checkbox" />
          <span>I understand and consent to voice capture for this demo.</span>
        </label>
        <button
          className="primary-button"
          disabled={!checked || busy}
          onClick={() => void submitConsent()}
          type="button"
        >
          {busy ? "Saving…" : "Continue"}
        </button>
        {error ? <p className="error" role="alert">{error}</p> : null}
      </section>
    </div>
  );
}

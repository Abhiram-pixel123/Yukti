"use client";

import { FormEvent, useState } from "react";
import { activateInvite, login, registerOwner } from "@/lib/api";
import { renderUiMessage, useI18n, type UiMessage } from "@/lib/i18n";

type AuthMode = "login" | "register" | "activate";

export function AuthPanel({
  onAuthenticated,
  onDemoLogin,
}: {
  onAuthenticated: () => Promise<void>;
  onDemoLogin: () => Promise<void>;
}) {
  const [mode, setMode] = useState<AuthMode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [restaurantName, setRestaurantName] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [message, setMessage] = useState<UiMessage | null>(null);
  const { language, setLanguage, t } = useI18n();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      if (mode === "login") {
        await login(email, password);
      } else if (mode === "register") {
        await registerOwner({
          name,
          email,
          password,
          restaurant_name: restaurantName,
        });
      } else {
        await activateInvite({
          email,
          invite_code: inviteCode,
          password,
          preferred_language: language,
        });
      }
      await onAuthenticated();
    } catch (error) {
      setMessage({
        key: "Request failed: {detail}",
        values: { detail: error instanceof Error ? error.message : t("Request failed") },
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleDemoLogin() {
    setDemoBusy(true);
    setMessage(null);
    try {
      await onDemoLogin();
    } catch (error) {
      setMessage({
        key: "Request failed: {detail}",
        values: { detail: error instanceof Error ? error.message : t("Request failed") },
      });
    } finally {
      setDemoBusy(false);
    }
  }

  const title = mode === "register" ? "Create your account" : mode === "activate" ? "Activate invitation" : "Welcome back";

  return (
    <main className="min-h-screen bg-[#f3f8f8] px-4 py-10 text-slate-900 sm:py-16">
      <section className="mx-auto w-full max-w-md overflow-hidden rounded-2xl border border-teal-100 bg-white shadow-sm">
        <header className="border-b border-teal-100 bg-teal-700 px-6 py-5 text-white">
          <div className="flex items-start justify-between gap-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-teal-100">{t("Yukti · Restaurant operations")}</p>
            <select
              aria-label={t("Language")}
              value={language}
              onChange={(event) => setLanguage(event.target.value as "en" | "hi" | "te")}
              className="rounded-md border border-teal-500 bg-teal-800 px-2 py-1 text-xs text-white"
            >
              <option value="en">{t("English")}</option>
              <option value="hi">{t("Hindi")}</option>
              <option value="te">{t("Telugu")}</option>
            </select>
          </div>
          <h1 className="mt-1 text-2xl font-extrabold">{t(title)}</h1>
        </header>
        <form className="space-y-4 p-6" onSubmit={onSubmit}>
          <div className="flex rounded-lg border border-teal-200 bg-teal-50 p-1">
            <button type="button" onClick={() => { setMode("login"); setMessage(null); }} className={`flex-1 rounded-md py-2 text-sm font-semibold ${mode === "login" ? "bg-teal-700 text-white" : "text-teal-900"}`}>{t("Sign in")}</button>
            <button type="button" onClick={() => { setMode("register"); setMessage(null); }} className={`flex-1 rounded-md py-2 text-sm font-semibold ${mode === "register" ? "bg-teal-700 text-white" : "text-teal-900"}`}>{t("Create owner account")}</button>
            <button type="button" onClick={() => { setMode("activate"); setMessage(null); }} className={`flex-1 rounded-md py-2 text-sm font-semibold ${mode === "activate" ? "bg-teal-700 text-white" : "text-teal-900"}`}>{t("Activate invitation")}</button>
          </div>

          {mode === "register" && (
            <>
              <label className="block text-sm font-semibold text-slate-700">{t("Your name")}
                <input autoComplete="name" className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-normal outline-none focus:border-teal-600" value={name} onChange={(event) => setName(event.target.value)} required maxLength={120} />
              </label>
              <label className="block text-sm font-semibold text-slate-700">{t("Restaurant name")}
                <input className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-normal outline-none focus:border-teal-600" value={restaurantName} onChange={(event) => setRestaurantName(event.target.value)} required minLength={2} maxLength={120} />
              </label>
            </>
          )}

          <label className="block text-sm font-semibold text-slate-700">{t("Email")}
            <input type="email" autoComplete="email" className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-normal outline-none focus:border-teal-600" value={email} onChange={(event) => setEmail(event.target.value)} required maxLength={254} />
          </label>

          {mode === "activate" && (
            <label className="block text-sm font-semibold text-slate-700">{t("Staff invite code")}
              <input autoComplete="one-time-code" className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-mono font-normal outline-none focus:border-teal-600" value={inviteCode} onChange={(event) => setInviteCode(event.target.value)} required minLength={20} maxLength={128} />
            </label>
          )}

          <label className="block text-sm font-semibold text-slate-700">{t(mode === "activate" ? "Set your password" : "Password")}
            <input type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={mode === "login" ? 1 : 10} maxLength={128} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-normal outline-none focus:border-teal-600" value={password} onChange={(event) => setPassword(event.target.value)} required />
          </label>

          <button disabled={busy || demoBusy} className="w-full rounded-lg bg-teal-700 px-4 py-3 text-sm font-bold text-white hover:bg-teal-800 disabled:opacity-60" type="submit">
            {busy ? t("Please wait…") : t(mode === "register" ? "Create restaurant" : mode === "activate" ? "Activate account" : "Sign in")}
          </button>
          {mode === "login" && (
            <button
              type="button"
              disabled={busy || demoBusy}
              onClick={() => void handleDemoLogin()}
              className="w-full rounded-lg border-2 border-amber-300 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-950 hover:border-amber-400 hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {demoBusy ? t("Opening public demo…") : t("Explore Yukti — Demo Login")}
            </button>
          )}
          {message && <p role="status" className="rounded-lg border border-teal-100 bg-teal-50 px-3 py-2.5 text-sm text-teal-950">{renderUiMessage(message, t)}</p>}
        </form>
      </section>
    </main>
  );
}

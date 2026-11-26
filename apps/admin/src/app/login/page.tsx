"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { isPlatformAdmin, supabase } from "@/lib/supabase";
import { errorText, t } from "@/i18n/t";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const sb = supabase();
      const { data, error: signInError } = await sb.auth.signInWithPassword({ email: email.trim(), password });
      if (signInError || !data.user) {
        setError(errorText("invalid_credentials"));
        return;
      }
      if (!(await isPlatformAdmin(data.user.id))) {
        await sb.auth.signOut();
        setError(errorText("not_platform_admin"));
        return;
      }
      router.replace("/");
    } catch {
      setError(errorText("network"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto w-full max-w-sm flex-1 px-4 py-12">
      <h1 className="text-2xl font-bold">{t("app.name")}</h1>
      <p className="mt-1 text-muted">{t("login.title")}</p>

      <form onSubmit={onSubmit} className="mt-8 flex flex-col gap-4">
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">{t("login.email")}</span>
          <input
            type="email"
            dir="ltr"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="min-h-11 rounded-lg border border-border bg-background px-3"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">{t("login.password")}</span>
          <input
            type="password"
            dir="ltr"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="min-h-11 rounded-lg border border-border bg-background px-3"
          />
        </label>

        {error && (
          <p role="alert" className="rounded-lg bg-danger-bg px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="min-h-11 rounded-lg bg-foreground px-4 font-medium text-background disabled:opacity-60"
        >
          {busy ? t("login.submitting") : t("login.submit")}
        </button>
      </form>
    </main>
  );
}

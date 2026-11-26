"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Field, Loading, Screen, inputClass } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { supabase } from "@/lib/supabase";
import { loadSession, routeFor } from "@/lib/session";
import { useSession } from "@/lib/useSession";

// تغيير كلمة المرور المؤقتة عند أول دخول (القسم 2.1). 6 أحرف على الأقل (القسم 11.3).
// قاعدة البيانات تزيل علامة must_change_password فقط عندما تتغير كلمة المرور فعلاً.
const MIN_LENGTH = 6;

export default function ChangePasswordPage() {
  const router = useRouter();
  const { t } = useI18n();
  const { session, logout } = useSession("/change-password");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!session) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < MIN_LENGTH) return setError(t("errors.password_too_short"));
    if (password !== confirm) return setError(t("errors.password_mismatch"));

    setBusy(true);
    try {
      const { error: updateError } = await supabase().auth.updateUser({ password });
      if (updateError) {
        const code = (updateError as { code?: string }).code;
        if (code === "same_password") setError(t("errors.same_password"));
        else if (code === "weak_password") setError(t("errors.password_too_short"));
        else setError(t("errors.unknown"));
        return;
      }
      setPassword("");
      setConfirm("");
      const state = await loadSession();
      if (state.kind === "ok") router.replace(routeFor(state.session));
    } catch {
      setError(t("errors.network"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <p className="text-muted">{session.staff.display_name} · {session.shop.name}</p>
      <h1 className="mt-1 text-2xl font-bold">{t("password.title")}</h1>
      <p className="mt-2 text-muted">{t("password.explain")}</p>

      <form onSubmit={onSubmit} className="mt-8 flex flex-col gap-4">
        <Field label={t("password.new")} hint={t("password.hint")}>
          <input
            type="password"
            dir="ltr"
            autoFocus
            autoComplete="new-password"
            minLength={MIN_LENGTH}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={inputClass}
          />
        </Field>
        <Field label={t("password.confirm")}>
          <input
            type="password"
            dir="ltr"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className={inputClass}
          />
        </Field>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" disabled={busy || !password || !confirm}>
          {busy ? t("password.saving") : t("password.save")}
        </Button>
        <Button variant="ghost" onClick={() => void logout()}>
          {t("common.signOut")}
        </Button>
      </form>
    </Screen>
  );
}

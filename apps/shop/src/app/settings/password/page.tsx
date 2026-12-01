"use client";

import { useState } from "react";
import { AppHeader } from "@/components/AppHeader";
import { Alert, Button, Field, Loading, Screen, inputClass } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/useSession";

// تغيير كلمة المرور اختيارياً من الإعدادات، لكل مستخدم (11.12). 6 أحرف على الأقل (11.3).
const MIN_LENGTH = 6;

export default function SettingsPasswordPage() {
  const { t } = useI18n();
  const { session } = useSession("app");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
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
    setDone(false);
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
      setDone(true);
    } catch {
      setError(t("errors.network"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <AppHeader title={t("settings.password.title")} back="/settings" />
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <Field label={t("password.new")} hint={t("password.hint")}>
          <input
            type="password"
            dir="ltr"
            autoComplete="new-password"
            minLength={MIN_LENGTH}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={inputClass}
          />
        </Field>
        <Field label={t("password.confirm")}>
          <input type="password" dir="ltr" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={inputClass} />
        </Field>
        {error && <Alert>{error}</Alert>}
        {done && <Alert tone="info">{t("settings.password.done")}</Alert>}
        <Button type="submit" disabled={busy || !password || !confirm}>
          {busy ? t("password.saving") : t("password.save")}
        </Button>
      </form>
    </Screen>
  );
}

"use client";

import { useEffect, useState } from "react";
import { AdminShell } from "@/components/AdminShell";
import { Alert, Card, Field, Loading, buttonClass, inputClass } from "@/components/ui";
import { errorKey, rpc } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import { errorText, t } from "@/i18n/t";

// إعدادات اللوحة (القسم 6، اللوحة 7): السعر الافتراضي، ومدة التجربة، ورقم الدعم (الشاشة المقفلة وتنبيه الانتهاء).

interface Settings {
  default_monthly_price: number | null;
  default_trial_days: number | null;
  support_phone: string | null;
}

const toInt = (v: string) => (v.trim() === "" ? null : /^\d+$/.test(v.trim()) ? Number(v.trim()) : NaN);

export default function SettingsPage() {
  const [form, setForm] = useState<{ price: string; days: string; phone: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    supabase()
      .from("platform_settings")
      .select("default_monthly_price, default_trial_days, support_phone")
      .single()
      .then(({ data, error: e }) => {
        if (cancelled) return;
        if (e) return setError(errorText(e.message));
        const s = data as Settings;
        setForm({ price: s.default_monthly_price?.toString() ?? "", days: s.default_trial_days?.toString() ?? "", phone: s.support_phone ?? "" });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setError(null);
    setSaved(false);
    const price = toInt(form.price);
    const days = toInt(form.days);
    if (Number.isNaN(price)) return setError(errorText("invalid_monthly_price"));
    if (Number.isNaN(days)) return setError(errorText("invalid_trial_days"));
    setBusy(true);
    try {
      await rpc("admin_update_settings", { p_monthly_price: price, p_trial_days: days, p_support_phone: form.phone });
      setSaved(true);
    } catch (err) {
      setError(errorText(errorKey(err)));
    } finally {
      setBusy(false);
    }
  }

  const set = (k: "price" | "days" | "phone") => (e: React.ChangeEvent<HTMLInputElement>) => {
    setSaved(false);
    setForm((f) => (f ? { ...f, [k]: e.target.value } : f));
  };

  return (
    <AdminShell title={t("settings.title")}>
      {!form ? (
        error ? <Alert>{error}</Alert> : <Loading />
      ) : (
        <div className="max-w-md">
          <Card title={t("settings.title")}>
            <form onSubmit={save} className="flex flex-col gap-3">
              <Field label={t("settings.price")} hint={t("settings.priceHint")}>
                <input dir="ltr" inputMode="numeric" value={form.price} onChange={set("price")} className={inputClass} />
              </Field>
              <Field label={t("settings.trialDays")} hint={t("settings.trialDaysHint")}>
                <input dir="ltr" inputMode="numeric" value={form.days} onChange={set("days")} className={inputClass} />
              </Field>
              <Field label={t("settings.supportPhone")} hint={t("settings.supportPhoneHint")}>
                <input dir="ltr" inputMode="numeric" value={form.phone} onChange={set("phone")} className={inputClass} />
              </Field>
              {error && <Alert>{error}</Alert>}
              {saved && <Alert tone="success">{t("common.saved")}</Alert>}
              <button type="submit" disabled={busy} className={buttonClass.primary}>
                {busy ? t("common.saving") : t("common.save")}
              </button>
            </form>
          </Card>
        </div>
      )}
    </AdminShell>
  );
}

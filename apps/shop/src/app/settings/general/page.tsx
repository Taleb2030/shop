"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { Alert, Button, Field, Loading, Screen, inputClass } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import { loadAccessoryCategories, loadShopSettings, type ShopSettings } from "@/lib/data";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/useSession";

// إعدادات عامة: مدة تأخر الدين بلا موعد (القسم 2.10)، ونطاق الجرد (11.11، نُقل من شاشة الجرد).

export default function GeneralSettingsPage() {
  const router = useRouter();
  const { t } = useI18n();
  const { session } = useSession("app");
  const [settings, setSettings] = useState<ShopSettings | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (session && !can(session.staff, "manage_settings")) router.replace("/settings");
  }, [session, router]);

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    Promise.all([loadShopSettings(), loadAccessoryCategories()])
      .then(([s, c]) => {
        if (cancelled) return;
        setSettings(s);
        setCategories(c);
      })
      .catch((err) => !cancelled && setError(errorMessage(err, t)));
    return () => {
      cancelled = true;
    };
  }, [session, t]);

  if (!session || (!settings && !error)) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  return (
    <Screen>
      <AppHeader title={t("settings.general.title")} back="/settings" />
      {error && <Alert>{error}</Alert>}
      {settings && (
        <div className="flex flex-col gap-6">
          <OverdueDays initial={settings.debt_overdue_days} />
          <CountScope initialPhones={settings.count_phones} initialSkip={settings.count_skip_categories} categories={categories} />
        </div>
      )}
    </Screen>
  );
}

function OverdueDays({ initial }: { initial: number }) {
  const { t } = useI18n();
  const [days, setDays] = useState(String(initial));
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1 || n > 365) return setError(t("errors.invalid_days"));
    setBusy(true);
    try {
      const { error: rpcError } = await supabase().rpc("set_debt_overdue_days", { p_days: n });
      if (rpcError) return setError(errorMessage(rpcError, t));
      setSaved(true);
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-border p-4">
      <form onSubmit={save} className="flex flex-col gap-3">
        <Field label={t("settings.general.overdueDays")} hint={t("settings.general.overdueHint")}>
          <input
            required
            dir="ltr"
            inputMode="numeric"
            value={days}
            onChange={(e) => {
              setDays(e.target.value.replace(/\D/g, ""));
              setSaved(false);
            }}
            className={inputClass}
          />
        </Field>
        {error && <Alert>{error}</Alert>}
        {saved && <Alert tone="info">{t("settings.saved")}</Alert>}
        <Button type="submit" disabled={busy}>
          {busy ? t("common.saving") : t("common.save")}
        </Button>
      </form>
    </section>
  );
}

// نطاق الجرد (11.11): الهواتف نعم/لا، وكل صنف إكسسوارات نعم/لا. ما لا يُختار لا يُمس.
function CountScope({ initialPhones, initialSkip, categories }: { initialPhones: boolean; initialSkip: string[]; categories: string[] }) {
  const { t } = useI18n();
  const [phones, setPhones] = useState(initialPhones);
  const [skip, setSkip] = useState<string[]>(initialSkip);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const { error: rpcError } = await supabase().rpc("set_count_scope", { p_phones: phones, p_skip_categories: skip });
      if (rpcError) return setError(errorMessage(rpcError, t));
      setSaved(true);
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  const change = (fn: () => void) => {
    fn();
    setSaved(false);
  };

  return (
    <section className="flex flex-col gap-2 rounded-xl border border-border p-4">
      <h2 className="font-semibold">{t("settings.general.countScope")}</h2>
      <p className="text-sm text-muted">{t("count.scopeHint")}</p>
      <label className="flex min-h-11 items-center gap-3">
        <input type="checkbox" checked={phones} onChange={(e) => change(() => setPhones(e.target.checked))} className="size-5" />
        {t("stock.tabs.phones")}
      </label>
      {categories.map((c) => (
        <label key={c} className="flex min-h-11 items-center gap-3">
          <input
            type="checkbox"
            checked={!skip.includes(c)}
            onChange={(e) => change(() => setSkip((s) => (e.target.checked ? s.filter((x) => x !== c) : [...s, c])))}
            className="size-5"
          />
          {c}
        </label>
      ))}
      {categories.length === 0 && <p className="text-sm text-muted">{t("settings.general.noCategories")}</p>}
      {error && <Alert>{error}</Alert>}
      {saved && <Alert tone="info">{t("settings.saved")}</Alert>}
      <Button onClick={() => void save()} disabled={busy}>
        {busy ? t("common.saving") : t("common.save")}
      </Button>
    </section>
  );
}

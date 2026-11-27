"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { Alert, Button, Field, Loading, Screen, inputClass } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage, labelOf } from "@/i18n/labels";
import { loadPaymentMethods, type PaymentMethod } from "@/lib/data";
import { formatMoney, parseAmount } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/useSession";

// «ابدأ العمل» (القسم 2.3): رصيد البداية لكل طريقة دفع مالية في تلك اللحظة، ثم يُسجَّل started_at.
// بعدها: الأرصدة مقفلة (التصحيح عبر المطابقة)، ولا حذف لأي منتج (التصحيح عبر الجرد). للمالك فقط، مرة واحدة.

export default function StartShopPage() {
  const router = useRouter();
  const { t } = useI18n();
  const { session } = useSession("app");
  const [methods, setMethods] = useState<PaymentMethod[] | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!session) return;
    if (session.shop.started || !can(session.staff, "start_shop")) {
      router.replace("/");
      return;
    }
    let cancelled = false;
    loadPaymentMethods()
      .then((all) => {
        if (cancelled) return;
        const money = all.filter((m) => (m.kind === "cash" || m.kind === "app") && m.is_enabled);
        setMethods(money);
        setValues(Object.fromEntries(money.map((m) => [m.id, ""])));
      })
      .catch((err) => !cancelled && setError(errorMessage(err, t)));
    return () => {
      cancelled = true;
    };
  }, [session, router, t]);

  if (!session || !methods) {
    return (
      <Screen>
        {error ? <Alert>{error}</Alert> : <Loading label={t("common.loading")} />}
      </Screen>
    );
  }

  const parsed = Object.fromEntries(methods.map((m) => [m.id, parseAmount(values[m.id] ?? "")]));
  const invalid = methods.some((m) => parsed[m.id] === undefined);
  const total = methods.reduce((s, m) => s + (parsed[m.id] ?? 0), 0);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const balances = Object.fromEntries(methods!.map((m) => [m.id, parsed[m.id] ?? 0]));
      const { error: rpcError } = await supabase().rpc("start_shop", { p_balances: balances });
      if (rpcError) {
        setConfirming(false);
        return setError(errorMessage(rpcError, t));
      }
      router.replace("/");
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <AppHeader title={t("home.startWorking")} />
      <p className="text-muted">{t("start.explain")}</p>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (invalid) return setError(t("errors.invalid_amount"));
          setError(null);
          setConfirming(true);
        }}
        className="mt-6 flex flex-col gap-4"
      >
        {methods.map((m) => (
          <Field key={m.id} label={labelOf(m, t, "paymentMethods")}>
            <input
              dir="ltr"
              inputMode="numeric"
              placeholder="0"
              value={values[m.id] ?? ""}
              onChange={(e) => setValues((v) => ({ ...v, [m.id]: e.target.value }))}
              className={inputClass}
            />
          </Field>
        ))}
        <p className="text-sm text-muted">{t("start.emptyIsZero")}</p>
        <div className="flex items-center justify-between rounded-xl bg-surface px-4 py-3">
          <span>{t("start.total")}</span>
          <span className="font-bold">{formatMoney(total, t)}</span>
        </div>
        {error && <Alert>{error}</Alert>}

        {confirming ? (
          <div className="flex flex-col gap-3 rounded-xl border border-warning bg-warning-bg p-4">
            <p className="font-semibold text-warning">{t("start.warningTitle")}</p>
            <ul className="list-disc ps-5 text-sm text-warning">
              <li>{t("start.warningBalances")}</li>
              <li>{t("start.warningProducts")}</li>
              <li>{t("start.warningSales")}</li>
            </ul>
            <Button onClick={() => void start()} disabled={busy}>
              {busy ? t("common.saving") : t("start.confirm")}
            </Button>
            <Button variant="secondary" onClick={() => setConfirming(false)} disabled={busy}>
              {t("common.cancel")}
            </Button>
          </div>
        ) : (
          <Button type="submit">{t("home.startWorking")}</Button>
        )}
      </form>
    </Screen>
  );
}

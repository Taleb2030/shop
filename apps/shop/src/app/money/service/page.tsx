"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { BalanceWarning, MoneyMethodSelect, defaultCash, useBalances } from "@/components/MoneyBits";
import { Alert, Button, Field, Loading, Screen, inputClass } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import { loadPaymentMethods, type PaymentMethod } from "@/lib/data";
import { formatMoney, parseAmount } from "@/lib/format";
import { runOrQueue } from "@/lib/offline";
import { useSession } from "@/lib/useSession";

// الخدمة (القسم 2.13): تصليح، نقل بيانات، فك قفل… مبلغ داخل + طريقة + ملاحظة، وتكلفة اختيارية مع طريقتها.
// ربح الخدمة = المبلغ − تكلفتها، والتكلفة لا تُسجَّل مصروفاً (السيناريو 15).

export default function ServicePage() {
  const router = useRouter();
  const { t } = useI18n();
  const { session } = useSession("app");
  const [methods, setMethods] = useState<PaymentMethod[] | null>(null);
  const [amount, setAmount] = useState("");
  const [methodId, setMethodId] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [costOn, setCostOn] = useState(false);
  const [cost, setCost] = useState("");
  const [costMethodId, setCostMethodId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [clientId, setClientId] = useState(() => crypto.randomUUID());
  const [version, setVersion] = useState(0);
  const balances = useBalances(session, version);

  useEffect(() => {
    if (!session) return;
    if (!session.shop.started || !can(session.staff, "record_service")) {
      router.replace("/");
      return;
    }
    let cancelled = false;
    loadPaymentMethods()
      .then((m) => {
        if (cancelled) return;
        setMethods(m);
        setMethodId(defaultCash(m));
        setCostMethodId(defaultCash(m));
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

  const value = parseAmount(amount);
  const costValue = costOn ? parseAmount(cost) : 0;
  const profit = value != null && costValue != null ? value - costValue : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setDone(null);
    if (!value) return setError(t("errors.invalid_amount"));
    if (costOn && !costValue) return setError(t("errors.invalid_amount"));
    setBusy(true);
    try {
      const r = await runOrQueue<{ profit: number }>(
        "record_service",
        {
          p_client_id: clientId,
          p_amount: value,
          p_method_id: methodId,
          p_reference_no: reference || null,
          p_note: note || null,
          p_cost: costOn ? costValue : null,
          p_cost_method_id: costOn ? costMethodId : null,
        },
        "service",
        { amount: value },
      );
      setDone(r.queued ? t("offline.queued") : t("money.serviceSaved", { profit: formatMoney(r.data.profit, t) }));
      setClientId(crypto.randomUUID());
      setAmount("");
      setReference("");
      setNote("");
      setCost("");
      setCostOn(false);
      setVersion((v) => v + 1);
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <AppHeader title={t("money.actions.service")} back="/money" />
      {done && (
        <div className="mb-4">
          <Alert tone="info">{done}</Alert>
        </div>
      )}
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label={t("money.serviceNote")} hint={t("money.serviceNoteHint")}>
          <input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
        </Field>
        <Field label={t("money.serviceAmount")}>
          <input required dir="ltr" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputClass} />
        </Field>
        <Field label={t("debts.paidTo")}>
          <MoneyMethodSelect methods={methods} value={methodId} onChange={setMethodId} label={t("debts.paidTo")} />
        </Field>
        {methods.find((m) => m.id === methodId)?.kind === "app" && (
          <Field label={`${t("sale.reference")} (${t("common.optional")})`}>
            <input dir="ltr" value={reference} onChange={(e) => setReference(e.target.value)} className={inputClass} />
          </Field>
        )}

        <label className="flex min-h-10 items-center gap-2">
          <input type="checkbox" checked={costOn} onChange={(e) => setCostOn(e.target.checked)} className="size-5" />
          {t("money.serviceCostToggle")}
        </label>
        {costOn && (
          <div className="flex flex-col gap-3 rounded-xl border border-border p-3">
            <Field label={t("money.serviceCost")} hint={t("money.serviceCostHint")}>
              <input dir="ltr" inputMode="numeric" value={cost} onChange={(e) => setCost(e.target.value)} className={inputClass} />
            </Field>
            <Field label={t("extraCost.paidFrom")}>
              <MoneyMethodSelect methods={methods} value={costMethodId} onChange={setCostMethodId} label={t("extraCost.paidFrom")} />
            </Field>
            <BalanceWarning balances={balances} methodId={costMethodId} amount={costValue} />
          </div>
        )}

        {profit != null && value != null && value > 0 && (
          <div className="flex items-center justify-between rounded-xl bg-surface px-4 py-3">
            <span>{t("money.serviceProfit")}</span>
            <span className="font-bold">{formatMoney(profit, t)}</span>
          </div>
        )}

        {error && <Alert>{error}</Alert>}
        <Button type="submit" disabled={busy}>
          {busy ? t("common.saving") : t("common.save")}
        </Button>
      </form>
    </Screen>
  );
}

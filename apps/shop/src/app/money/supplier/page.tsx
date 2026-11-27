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
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/useSession";

// دفع ثمن البضاعة للمورد يوم حدوثه (القسم 2.13). ليس مصروفاً. لا ديون للموردين في النسخة الأولى. المالك فقط.

export default function SupplierPaymentPage() {
  const router = useRouter();
  const { t } = useI18n();
  const { session } = useSession("app");
  const [methods, setMethods] = useState<PaymentMethod[] | null>(null);
  const [amount, setAmount] = useState("");
  const [methodId, setMethodId] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [clientId, setClientId] = useState(() => crypto.randomUUID());
  const [version, setVersion] = useState(0);
  const balances = useBalances(session, version);

  useEffect(() => {
    if (!session) return;
    if (!session.shop.started || !can(session.staff, "stock_purchase")) {
      router.replace("/");
      return;
    }
    let cancelled = false;
    loadPaymentMethods()
      .then((m) => {
        if (cancelled) return;
        setMethods(m);
        setMethodId(defaultCash(m));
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

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setDone(null);
    if (!value) return setError(t("errors.invalid_amount"));
    setBusy(true);
    try {
      const { error: rpcError } = await supabase().rpc("record_stock_purchase", {
        p_client_id: clientId,
        p_amount: value,
        p_method_id: methodId,
        p_reference_no: reference || null,
        p_note: note || null,
      });
      if (rpcError) return setError(errorMessage(rpcError, t));
      setDone(t("money.supplierSaved", { amount: formatMoney(value, t) }));
      setClientId(crypto.randomUUID());
      setAmount("");
      setReference("");
      setNote("");
      setVersion((v) => v + 1);
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <AppHeader title={t("money.actions.supplier")} back="/money" />
      <p className="-mt-3 mb-4 text-sm text-muted">{t("money.supplierHint")}</p>
      {done && (
        <div className="mb-4">
          <Alert tone="info">{done}</Alert>
        </div>
      )}
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label={t("debts.amount")}>
          <input required dir="ltr" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputClass} />
        </Field>
        <Field label={t("credit.paidFrom")}>
          <MoneyMethodSelect methods={methods} value={methodId} onChange={setMethodId} label={t("credit.paidFrom")} />
        </Field>
        {methods.find((m) => m.id === methodId)?.kind === "app" && (
          <Field label={`${t("sale.reference")} (${t("common.optional")})`}>
            <input dir="ltr" value={reference} onChange={(e) => setReference(e.target.value)} className={inputClass} />
          </Field>
        )}
        <BalanceWarning balances={balances} methodId={methodId} amount={value} />
        <Field label={`${t("common.note")} (${t("common.optional")})`}>
          <input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
        </Field>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" disabled={busy}>
          {busy ? t("common.saving") : t("common.save")}
        </Button>
      </form>
    </Screen>
  );
}

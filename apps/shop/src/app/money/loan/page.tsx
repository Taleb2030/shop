"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { CustomerPicker, type CustomerChoice } from "@/components/CustomerPicker";
import { BalanceWarning, MoneyMethodSelect, defaultCash, useBalances } from "@/components/MoneyBits";
import { Alert, Button, Field, Loading, Screen, inputClass } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import { loadPaymentMethods, loadStaff, type PaymentMethod, type StaffMember } from "@/lib/data";
import { formatMoney, parseAmount } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/useSession";

// السلفة النقدية (القسم 2.10): مال يخرج ديناً لشخص أو لبائع. ليست مصروفاً، ولا تُنقص الربح،
// وتُنقص رصيد الطريقة. تظهر في الديون بعلامة «سلفة». المالك فقط.
// إن أخذ المالك نفسه مالاً فهو «سحب المالك»، لا سلفة.

export default function LoanPage() {
  const router = useRouter();
  const { t } = useI18n();
  const { session } = useSession("app");
  const [methods, setMethods] = useState<PaymentMethod[] | null>(null);
  const [staffList, setStaffList] = useState<StaffMember[]>([]);
  const [to, setTo] = useState<"person" | "staff">("person");
  const [customer, setCustomer] = useState<CustomerChoice>({ kind: "new", name: "", phone: "" });
  const [staffId, setStaffId] = useState("");
  const [amount, setAmount] = useState("");
  const [methodId, setMethodId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [clientId, setClientId] = useState(() => crypto.randomUUID());
  const [version, setVersion] = useState(0);
  const balances = useBalances(session, version);

  useEffect(() => {
    if (!session) return;
    if (!session.shop.started || !can(session.staff, "record_loan")) {
      router.replace("/");
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const [m, s] = await Promise.all([loadPaymentMethods(), loadStaff()]);
        if (cancelled) return;
        setMethods(m);
        setMethodId(defaultCash(m));
        setStaffList(s.filter((x) => x.is_active && x.role === "employee"));
      } catch (err) {
        if (!cancelled) setError(errorMessage(err, t));
      }
    })();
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
    if (to === "staff" && !staffId) return setError(t("money.chooseStaff"));
    if (to === "person" && customer.kind === "new" && !customer.name.trim()) return setError(t("errors.customer_name_required"));
    setBusy(true);
    try {
      const { error: rpcError } = await supabase().rpc("record_loan", {
        p_client_id: clientId,
        p_amount: value,
        p_method_id: methodId,
        p_customer: to === "person" ? (customer.kind === "existing" ? { id: customer.customer.id } : { name: customer.name, phone: customer.phone }) : null,
        p_staff_debtor: to === "staff" ? staffId : null,
        p_due_date: dueDate || null,
        p_note: note || null,
      });
      if (rpcError) return setError(errorMessage(rpcError, t));
      setDone(t("money.loanSaved", { amount: formatMoney(value, t) }));
      setClientId(crypto.randomUUID());
      setAmount("");
      setNote("");
      setDueDate("");
      setCustomer({ kind: "new", name: "", phone: "" });
      setVersion((v) => v + 1);
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <AppHeader title={t("money.actions.loan")} back="/money" />
      <p className="-mt-3 mb-4 text-sm text-muted">{t("money.loanHint")}</p>
      {done && (
        <div className="mb-4">
          <Alert tone="info">{done}</Alert>
        </div>
      )}
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-2">
          {(["person", "staff"] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={to === k}
              onClick={() => setTo(k)}
              className="min-h-12 rounded-xl border border-border aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary"
            >
              {t(`money.loanTo.${k}`)}
            </button>
          ))}
        </div>
        {to === "person" ? (
          <CustomerPicker value={customer} onChange={setCustomer} />
        ) : (
          <Field label={t("money.staffSubject")}>
            <select value={staffId} onChange={(e) => setStaffId(e.target.value)} className={inputClass}>
              <option value="">—</option>
              {staffList.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.display_name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label={t("debts.amount")}>
          <input required dir="ltr" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputClass} />
        </Field>
        <Field label={t("credit.paidFrom")}>
          <MoneyMethodSelect methods={methods} value={methodId} onChange={setMethodId} label={t("credit.paidFrom")} />
        </Field>
        <BalanceWarning balances={balances} methodId={methodId} amount={value} />
        <Field label={`${t("sale.dueDate")} (${t("common.optional")})`}>
          <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={inputClass} />
        </Field>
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

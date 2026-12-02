"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { BalanceWarning, MoneyMethodSelect, defaultCash, useBalances } from "@/components/MoneyBits";
import { Alert, Button, Field, Loading, Screen, inputClass } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage, labelOf } from "@/i18n/labels";
import {
  loadExpenseCategories,
  loadPaymentMethods,
  loadStaff,
  loadStaffLoanBalance,
  type ExpenseCategory,
  type PaymentMethod,
  type StaffMember,
} from "@/lib/data";
import { formatMoney, parseAmount } from "@/lib/format";
import { runOrQueue } from "@/lib/offline";
import { useSession } from "@/lib/useSession";

// المصروف (القسم 2.13 و2.10): تصنيف، ومبلغ، ودفع يُقسَّم على سطر أو أكثر (11.10)،
// و«البائع المعني» اختياري لأي تصنيف. «خصم من السلفة» يظهر فقط لبائع عليه سلفة مفتوحة.

interface Line {
  methodId: string;
  amount: string;
  reference: string;
}

export default function ExpensePage() {
  const router = useRouter();
  const { t } = useI18n();
  const { session } = useSession("app");
  const [categories, setCategories] = useState<ExpenseCategory[] | null>(null);
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [staffList, setStaffList] = useState<StaffMember[]>([]);
  const [categoryId, setCategoryId] = useState("");
  const [subject, setSubject] = useState("");
  const [loanOpen, setLoanOpen] = useState<number | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [clientId, setClientId] = useState(() => crypto.randomUUID());
  const [version, setVersion] = useState(0);
  const balances = useBalances(session, version);

  useEffect(() => {
    if (!session) return;
    if (!session.shop.started || !can(session.staff, "record_expense")) {
      router.replace("/");
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const [c, m, s] = await Promise.all([loadExpenseCategories(), loadPaymentMethods(), loadStaff()]);
        if (cancelled) return;
        setCategories(c.filter((x) => x.is_enabled));
        setMethods(m);
        setStaffList(s.filter((x) => x.is_active && x.role === "employee"));
        setLines([{ methodId: defaultCash(m), amount: "", reference: "" }]);
      } catch (err) {
        if (!cancelled) setError(errorMessage(err, t));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session, router, t]);

  // سلفة البائع المعني (إن كان مسموحاً برؤيتها)
  useEffect(() => {
    if (!subject) return;
    let cancelled = false;
    loadStaffLoanBalance(subject)
      .then((b) => !cancelled && setLoanOpen(b))
      .catch(() => !cancelled && setLoanOpen(null));
    return () => {
      cancelled = true;
    };
  }, [subject]);

  const loanOffset = methods.find((m) => m.kind === "loan_offset" && m.is_enabled);
  const offsetAllowed = !!subject && !!loanOffset && (loanOpen ?? 0) > 0;
  const total = useMemo(() => lines.reduce((s, l) => s + (parseAmount(l.amount) ?? 0), 0), [lines]);

  if (!session || !categories) {
    return (
      <Screen>
        {error ? <Alert>{error}</Alert> : <Loading label={t("common.loading")} />}
      </Screen>
    );
  }

  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setDone(null);
    if (!categoryId) return setError(t("errors.invalid_category"));
    if (lines.some((l) => !l.methodId || !parseAmount(l.amount))) return setError(t("errors.invalid_amount"));
    const offsetLine = lines.find((l) => l.methodId === loanOffset?.id);
    if (offsetLine && (parseAmount(offsetLine.amount) ?? 0) > (loanOpen ?? 0)) return setError(t("errors.loan_offset_exceeds"));
    setBusy(true);
    try {
      const r = await runOrQueue(
        "record_expense",
        {
          p_client_id: clientId,
          p_category_id: categoryId,
          p_payments: lines.map((l) => ({ method_id: l.methodId, amount: parseAmount(l.amount), reference_no: l.reference || null })),
          p_staff_subject: subject || null,
          p_note: note || null,
        },
        "expense",
        { amount: total },
      );
      setDone(r.queued ? t("offline.queued") : t("money.expenseSaved", { amount: formatMoney(total, t) }));
      setClientId(crypto.randomUUID());
      setLines([{ methodId: defaultCash(methods), amount: "", reference: "" }]);
      setNote("");
      setSubject("");
      setVersion((v) => v + 1);
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <AppHeader title={t("money.actions.expense")} back="/money" />
      {done && (
        <div className="mb-4">
          <Alert tone="info">{done}</Alert>
        </div>
      )}
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label={t("money.category")}>
          <div className="flex flex-wrap gap-2">
            {categories.map((c) => (
              <button
                key={c.id}
                type="button"
                aria-pressed={categoryId === c.id}
                onClick={() => setCategoryId(c.id)}
                className="min-h-11 rounded-xl border border-border px-3 aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary"
              >
                {labelOf(c, t, "expenseCategories")}
              </button>
            ))}
          </div>
        </Field>

        {staffList.length > 0 && (
          <Field label={`${t("money.staffSubject")} (${t("common.optional")})`} hint={t("money.staffSubjectHint")}>
            <select value={subject} onChange={(e) => setSubject(e.target.value)} className={inputClass}>
              <option value="">—</option>
              {staffList.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.display_name}
                </option>
              ))}
            </select>
          </Field>
        )}
        {offsetAllowed && <Alert tone="info">{t("money.loanOpen", { amount: formatMoney(loanOpen, t) })}</Alert>}

        <h2 className="font-semibold">{t("sale.payments")}</h2>
        {lines.map((l, i) => (
          <div key={i} className="flex flex-col gap-2 rounded-xl border border-border p-3">
            <div className="flex gap-2">
              <div className="flex-1">
                <MoneyMethodSelect
                  methods={methods}
                  value={l.methodId}
                  onChange={(id) => setLine(i, { methodId: id })}
                  label={t("extraCost.paidFrom")}
                  extra={offsetAllowed && loanOffset ? [loanOffset] : []}
                />
              </div>
              {lines.length > 1 && (
                <button
                  type="button"
                  onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                  aria-label={t("common.remove")}
                  className="flex size-12 items-center justify-center rounded-xl text-muted"
                >
                  ✕
                </button>
              )}
            </div>
            <input
              dir="ltr"
              inputMode="numeric"
              placeholder={t("debts.amount")}
              value={l.amount}
              onChange={(e) => setLine(i, { amount: e.target.value })}
              className={inputClass}
            />
            {methods.find((m) => m.id === l.methodId)?.kind === "app" && (
              <input
                dir="ltr"
                placeholder={`${t("sale.reference")} (${t("common.optional")})`}
                value={l.reference}
                onChange={(e) => setLine(i, { reference: e.target.value })}
                className={inputClass}
              />
            )}
            <BalanceWarning balances={balances} methodId={l.methodId} amount={parseAmount(l.amount)} />
          </div>
        ))}
        <Button variant="secondary" onClick={() => setLines((ls) => [...ls, { methodId: "", amount: "", reference: "" }])}>
          {t("money.addLine")}
        </Button>

        <Field label={`${t("common.note")} (${t("common.optional")})`}>
          <input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
        </Field>

        {error && <Alert>{error}</Alert>}
        <Button type="submit" disabled={busy}>
          {busy ? t("common.saving") : t("money.saveExpense", { amount: formatMoney(total, t) })}
        </Button>
      </form>
    </Screen>
  );
}

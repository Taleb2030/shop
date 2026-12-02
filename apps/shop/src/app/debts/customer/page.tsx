"use client";

import Link from "next/link";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { MethodPicker } from "@/components/MethodPicker";
import { Sheet } from "@/components/Sheet";
import { Alert, Button, Field, Loading, Screen, inputClass } from "@/components/ui";
import { VoidSheet } from "@/components/VoidSheet";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage, labelOf } from "@/i18n/labels";
import { loadCustomerAccount, loadPaymentMethods, type AccountTransaction, type CustomerAccount, type PaymentMethod } from "@/lib/data";
import { formatDate, formatMoney, parseAmount } from "@/lib/format";
import { receiptNumber } from "@/lib/receipt";
import { isOffline } from "@/lib/network";
import { runOrQueue } from "@/lib/offline";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/useSession";

// حساب زبون (القسم 2.10 و11.7): ديونه (المتأخر مميز)، ورصيده، والسداد من الأقدم أولاً،
// والإيداع والاسترداد، والإلغاء لمن يحق له.

type Action = "pay" | "deposit" | "withdraw";

function AccountView() {
  const { t, locale } = useI18n();
  const params = useSearchParams();
  const customerId = params.get("id");
  const { session } = useSession("app");
  const [account, setAccount] = useState<CustomerAccount | null>(null);
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [action, setAction] = useState<Action | null>(null);
  const [voiding, setVoiding] = useState<AccountTransaction | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!session || !customerId) return;
    let cancelled = false;
    (async () => {
      try {
        const [a, m] = await Promise.all([loadCustomerAccount(customerId), loadPaymentMethods()]);
        if (cancelled) return;
        setAccount(a);
        setMethods(m);
      } catch (err) {
        if (!cancelled) setError(errorMessage(err, t));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session, customerId, version, t]);

  const openDebts = useMemo(() => (account?.debts ?? []).filter((d) => d.status === "open"), [account]);
  const openTotal = openDebts.reduce((s, d) => s + d.remaining, 0);

  if (!session || (!account && !error)) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  const staff = session.staff;
  const canPay = session.shop.started && can(staff, "record_debt_payment");
  const methodLabel = (tx: AccountTransaction) => labelOf({ code: tx.method_code, name: tx.method_name }, t, "paymentMethods");

  function done(message: string) {
    setAction(null);
    setVoiding(null);
    setNotice(message);
    setVersion((v) => v + 1);
  }

  return (
    <Screen>
      <AppHeader title={account?.customer.name ?? account?.customer.phone ?? t("debts.title")} back="/debts" />
      {error && <Alert>{error}</Alert>}
      {notice && (
        <div className="mb-3">
          <Alert tone="info">{notice}</Alert>
        </div>
      )}
      {account && (
        <>
          {account.customer.phone && <p className="-mt-4 mb-4 text-sm text-muted" dir="ltr">{account.customer.phone}</p>}

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-surface px-4 py-3">
              <p className="text-sm text-muted">{t("debts.totalOpen")}</p>
              <p className="text-lg font-bold">{formatMoney(openTotal, t)}</p>
            </div>
            <div className="rounded-xl bg-surface px-4 py-3">
              <p className="text-sm text-muted">{t("credit.balance")}</p>
              <p className="text-lg font-bold text-primary">{formatMoney(account.credit, t)}</p>
            </div>
          </div>

          {canPay && (
            <div className="mt-4 grid grid-cols-3 gap-2">
              <Button onClick={() => setAction("pay")} disabled={openTotal === 0} className="px-2 text-sm">
                {t("debts.recordPayment")}
              </Button>
              <Button variant="secondary" onClick={() => setAction("deposit")} className="px-2 text-sm">
                {t("credit.deposit")}
              </Button>
              <Button variant="secondary" onClick={() => setAction("withdraw")} disabled={account.credit === 0} className="px-2 text-sm">
                {t("credit.withdraw")}
              </Button>
            </div>
          )}

          <h2 className="mt-6 mb-2 font-semibold">{t("debts.openDebts")}</h2>
          {openDebts.length === 0 ? (
            <p className="text-sm text-muted">{t("debts.noneOpen")}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {openDebts.map((d) => (
                <li key={d.id} className={`rounded-xl border px-4 py-3 ${d.overdue ? "border-danger bg-danger-bg" : "border-border"}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold">
                        {t(`debts.kinds.${d.kind}`)}
                        {d.receipt_no != null && (
                          <Link href={`/sales/receipt?id=${d.sale_id}`} className="ms-2 text-sm text-primary underline">
                            {t("receipt.number", { no: receiptNumber(d.receipt_no) })}
                          </Link>
                        )}
                      </p>
                      <p className="text-sm text-muted">
                        {d.opening_date_pending ? t("debts.dateAtStart") : formatDate(d.created_at, locale)}
                        {d.due_date && ` · ${t("debts.dueOn", { date: formatDate(d.due_date, locale) })}`}
                      </p>
                      {d.overdue && <p className="text-sm font-semibold text-danger">{t("debts.overdue")}</p>}
                      {d.note && <p className="text-sm text-muted">{d.note}</p>}
                    </div>
                    <div className="text-end">
                      <p className="font-bold">{formatMoney(d.remaining, t)}</p>
                      {d.remaining !== d.amount && <p className="text-xs text-muted">{t("debts.of", { amount: formatMoney(d.amount, t) })}</p>}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {account.transactions.length > 0 && (
            <>
              <h2 className="mt-6 mb-2 font-semibold">{t("debts.history")}</h2>
              <ul className="flex flex-col gap-2">
                {account.transactions.map((tx) => {
                  const canVoid =
                    !tx.voided_at &&
                    !tx.sale_id &&
                    can(staff, "void", { createdBy: tx.staff_id, createdAt: tx.created_at }) &&
                    ["debt_payment", "customer_deposit", "customer_withdrawal"].includes(tx.type);
                  return (
                    <li key={tx.id} className={`rounded-xl border border-border px-4 py-3 text-sm ${tx.voided_at ? "opacity-60" : ""}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">{t(`credit.types.${tx.type}`)}</span>
                        <span className={`font-semibold ${tx.voided_at ? "line-through" : ""}`}>{formatMoney(tx.amount, t)}</span>
                      </div>
                      <p className="text-muted">
                        {formatDate(tx.created_at, locale)} · {methodLabel(tx)} · {tx.staff_name}
                        {tx.reference_no && <span dir="ltr"> · #{tx.reference_no}</span>}
                      </p>
                      {tx.voided_at && <p className="text-danger">{t("void.voidedBecause", { reason: tx.void_reason ?? "" })}</p>}
                      {canVoid && (
                        <button type="button" onClick={() => setVoiding(tx)} className="mt-1 text-danger underline">
                          {t("void.action")}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </>
      )}

      {action && account && (
        <MoneySheet
          action={action}
          customerId={account.customer.id}
          openTotal={openTotal}
          credit={account.credit}
          methods={methods}
          onClose={() => setAction(null)}
          onDone={done}
        />
      )}
      {voiding && (
        <VoidSheet
          title={t("void.title")}
          description={t("void.transactionHint", { type: t(`credit.types.${voiding.type}`), amount: formatMoney(voiding.amount, t) })}
          rpc="void_transaction"
          args={{ p_transaction_id: voiding.id }}
          onClose={() => setVoiding(null)}
          onDone={() => done(t("void.done"))}
        />
      )}
    </Screen>
  );
}

function MoneySheet({
  action,
  customerId,
  openTotal,
  credit,
  methods,
  onClose,
  onDone,
}: {
  action: Action;
  customerId: string;
  openTotal: number;
  credit: number;
  methods: PaymentMethod[];
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { t } = useI18n();
  const [amount, setAmount] = useState(action === "pay" ? String(openTotal) : action === "withdraw" ? String(credit) : "");
  const [methodId, setMethodId] = useState(methods.find((m) => m.kind === "cash" && m.is_enabled)?.id ?? "");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [clientId] = useState(() => crypto.randomUUID());

  const value = parseAmount(amount);
  const method = methods.find((m) => m.id === methodId);
  const usingCredit = method?.kind === "customer_credit";
  const extra = action === "pay" && value ? Math.max(0, value - openTotal) : 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!value) return setError(t("errors.invalid_amount"));
    if (!method) return setError(t("errors.invalid_payment_method"));
    if (action === "pay" && usingCredit && value > openTotal) return setError(t("errors.amount_exceeds_debt"));
    if ((action === "withdraw" || usingCredit) && value > credit) return setError(t("errors.insufficient_credit"));
    // بلا إنترنت: سداد الدين فقط، وبطريقة مالية (11.14)
    if (isOffline() && (action !== "pay" || usingCredit)) return setError(t("offline.needsInternet"));
    setBusy(true);
    try {
      const fn = action === "pay" ? "record_debt_payment" : action === "deposit" ? "customer_deposit" : "customer_withdrawal";
      const args = {
        p_client_id: clientId,
        p_customer_id: customerId,
        p_amount: value,
        p_method_id: method.id,
        p_reference_no: reference || null,
        p_note: note || null,
      };
      let data: unknown;
      if (action === "pay" && !usingCredit) {
        const q = await runOrQueue("record_debt_payment", args, "debt_payment", { amount: value });
        if (q.queued) return onDone(t("offline.queued"));
        data = q.data;
      } else {
        const res = await supabase().rpc(fn, args);
        if (res.error) return setError(errorMessage(res.error, t));
        data = res.data;
      }
      const r = data as { paid?: number; deposit?: number };
      if (action === "pay") {
        onDone(
          r.deposit
            ? t("debts.paidWithDeposit", { paid: formatMoney(r.paid ?? 0, t), deposit: formatMoney(r.deposit, t) })
            : t("debts.paid", { paid: formatMoney(r.paid ?? value, t) }),
        );
      } else {
        onDone(action === "deposit" ? t("credit.deposited", { amount: formatMoney(value, t) }) : t("credit.withdrawn", { amount: formatMoney(value, t) }));
      }
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  const title = action === "pay" ? t("debts.recordPayment") : action === "deposit" ? t("credit.deposit") : t("credit.withdraw");

  return (
    <Sheet title={title} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        {action === "pay" && <p className="text-sm text-muted">{t("debts.oldestFirst", { total: formatMoney(openTotal, t) })}</p>}
        {action === "deposit" && <p className="text-sm text-muted">{t("credit.depositHint")}</p>}
        <Field label={t("debts.amount")}>
          <input autoFocus dir="ltr" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputClass} />
        </Field>
        {extra > 0 && !usingCredit && <Alert tone="info">{t("debts.extraAsDeposit", { amount: formatMoney(extra, t) })}</Alert>}
        <Field label={action === "withdraw" ? t("credit.paidFrom") : t("debts.paidTo")}>
          <MethodPicker methods={methods} value={methodId} onChange={setMethodId} credit={action === "pay" && credit > 0 ? credit : null} />
        </Field>
        {method?.kind === "app" && (
          <Field label={`${t("sale.reference")} (${t("common.optional")})`}>
            <input dir="ltr" value={reference} onChange={(e) => setReference(e.target.value)} className={inputClass} />
          </Field>
        )}
        <Field label={`${t("common.note")} (${t("common.optional")})`}>
          <input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
        </Field>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" disabled={busy}>
          {busy ? t("common.saving") : t("common.save")}
        </Button>
      </form>
    </Sheet>
  );
}

export default function CustomerAccountPage() {
  return (
    <Suspense fallback={null}>
      <AccountView />
    </Suspense>
  );
}

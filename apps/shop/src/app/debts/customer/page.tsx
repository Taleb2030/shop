"use client";

import Link from "next/link";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { Card, EmptyState, Hero, HeroChip, Pill, SectionTitle } from "@/components/design";
import { Icon } from "@/components/Icon";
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
          {account.customer.phone && (
            <p className="-mt-3 mb-4 text-sm text-muted">
              <bdi dir="ltr">{account.customer.phone}</bdi>
            </p>
          )}

          <Hero label={t("debts.totalOpen")} value={formatMoney(openTotal, t)}>
            <HeroChip>{t("debts.countDebts", { count: openDebts.length })}</HeroChip>
            {openDebts.some((d) => d.overdue) && <HeroChip gold>{t("debts.overdue")}</HeroChip>}
            <HeroChip>
              {t("credit.balance")} {formatMoney(account.credit, t)}
            </HeroChip>
          </Hero>

          {canPay && (
            <div className="mt-3 grid grid-cols-3 gap-2">
              <Button onClick={() => setAction("pay")} disabled={openTotal === 0} className="flex flex-col items-center justify-center gap-0.5 px-2 py-2 text-sm">
                <Icon name="debt" className="size-5" />
                {t("debts.recordPayment")}
              </Button>
              <Button variant="secondary" onClick={() => setAction("deposit")} className="flex flex-col items-center justify-center gap-0.5 px-2 py-2 text-sm">
                <Icon name="money" className="size-5 text-accent" />
                {t("credit.deposit")}
              </Button>
              <Button
                variant="secondary"
                onClick={() => setAction("withdraw")}
                disabled={account.credit === 0}
                className="flex flex-col items-center justify-center gap-0.5 px-2 py-2 text-sm"
              >
                <Icon name="upload" className="size-5 text-accent" />
                {t("credit.withdraw")}
              </Button>
            </div>
          )}

          <div className="mt-5 flex flex-col gap-2">
            <SectionTitle>{t("debts.openDebts")}</SectionTitle>
            {openDebts.length === 0 ? (
              <EmptyState icon="check" title={t("debts.noneOpen")} />
            ) : (
              openDebts.map((d) => (
                <Card key={d.id} className={d.overdue ? "border-danger" : ""}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 font-semibold">
                        {t(`debts.kinds.${d.kind}`)}
                        {d.overdue && <Pill tone="danger">{t("debts.overdue")}</Pill>}
                      </p>
                      <p className="text-sm text-muted">
                        {d.opening_date_pending ? t("debts.dateAtStart") : formatDate(d.created_at, locale)}
                        {d.due_date && ` · ${t("debts.dueOn", { date: formatDate(d.due_date, locale) })}`}
                      </p>
                      {d.receipt_no != null && (
                        <Link href={`/sales/receipt?id=${d.sale_id}`} className="mt-1 inline-flex items-center gap-1 text-sm text-accent underline">
                          <Icon name="receipt" className="size-4" />
                          {t("receipt.number", { no: receiptNumber(d.receipt_no) })}
                        </Link>
                      )}
                      {d.note && <p className="text-sm text-muted">{d.note}</p>}
                    </div>
                    <div className="shrink-0 text-end">
                      <p className="font-bold tabular-nums">{formatMoney(d.remaining, t)}</p>
                      {d.remaining !== d.amount && <p className="text-xs text-muted">{t("debts.of", { amount: formatMoney(d.amount, t) })}</p>}
                    </div>
                  </div>
                </Card>
              ))
            )}
          </div>

          {account.transactions.length > 0 && (
            <div className="mt-5 flex flex-col gap-2">
              <SectionTitle>{t("debts.history")}</SectionTitle>
              <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
                {account.transactions.map((tx) => {
                  const canVoid =
                    !tx.voided_at &&
                    !tx.sale_id &&
                    can(staff, "void", { createdBy: tx.staff_id, createdAt: tx.created_at }) &&
                    ["debt_payment", "customer_deposit", "customer_withdrawal"].includes(tx.type);
                  return (
                    <li key={tx.id} className={`px-4 py-3 text-sm ${tx.voided_at ? "opacity-60" : ""}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-2 font-semibold">
                          {t(`credit.types.${tx.type}`)}
                          {tx.voided_at && <Pill tone="danger">{t("receipt.status.voided")}</Pill>}
                        </span>
                        <span className={`font-semibold tabular-nums ${tx.voided_at ? "line-through" : ""}`}>{formatMoney(tx.amount, t)}</span>
                      </div>
                      {/* رقم العملية في عنصر مستقل الاتجاه، فلا يختلط بالاسم (كان يظهر «#88123alya») */}
                      <p className="text-muted">
                        {formatDate(tx.created_at, locale)} · {methodLabel(tx)} · {tx.staff_name}
                        {tx.reference_no && (
                          <>
                            {" · "}
                            <bdi dir="ltr">#{tx.reference_no}</bdi>
                          </>
                        )}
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
            </div>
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

"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { MenuRow, MenuSection } from "@/components/AppMenu";
import { EmptyState, Hero, HeroChip, IconBadge, Pill, SectionTitle } from "@/components/design";
import { Icon } from "@/components/Icon";
import { Alert, Loading, Screen, inputClass } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import { loadDebtsOverview, loadPaymentMethods, loadStaffLoans, type DebtOverviewRow, type PaymentMethod, type StaffLoans } from "@/lib/data";
import { MoneyMethodSelect, defaultCash } from "@/components/MoneyBits";
import { Sheet } from "@/components/Sheet";
import { Button, Field } from "@/components/ui";
import { parseAmount } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { formatMoney } from "@/lib/format";
import { useSession } from "@/lib/useSession";

// الديون حسب الزبون (الشاشة 7، القسم 2.10): المتأخر مميز، ومعه رصيد الزبون (القسم 11.7).

export default function DebtsPage() {
  const { t } = useI18n();
  const { session } = useSession("app");
  const [rows, setRows] = useState<DebtOverviewRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [loans, setLoans] = useState<StaffLoans[]>([]);
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [repaying, setRepaying] = useState<StaffLoans | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    loadDebtsOverview()
      .then((r) => !cancelled && setRows(r))
      .catch((err) => !cancelled && setError(errorMessage(err, t)));
    // سلف البائعين: المالك يرى الكل، والبائع سلفته هو فقط (11.10)
    loadStaffLoans()
      .then((l) => !cancelled && setLoans(l.filter((x) => x.open_total > 0)))
      .catch(() => {});
    loadPaymentMethods()
      .then((m) => !cancelled && setMethods(m))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [session, t, version]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!rows) return [];
    return q ? rows.filter((r) => `${r.name ?? ""} ${r.phone ?? ""}`.toLowerCase().includes(q)) : rows;
  }, [rows, query]);

  if (!session || (!rows && !error)) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  const total = (rows ?? []).reduce((s, r) => s + r.open_total, 0);
  const lateCount = (rows ?? []).filter((r) => r.overdue).length;
  const canOpening = can(session.staff, "add_opening_debt", { shopStarted: session.shop.started });

  return (
    <Screen>
      <AppHeader title={t("debts.title")} />
      {error && <Alert>{error}</Alert>}

      <div className="flex flex-col gap-4">
        <Hero label={t("debts.totalOpen")} value={formatMoney(total, t)}>
          <HeroChip>{t("debts.customersCount", { count: (rows ?? []).filter((r) => r.open_total > 0).length })}</HeroChip>
          {lateCount > 0 && <HeroChip gold>{t("debts.overdueCustomers")}: {lateCount}</HeroChip>}
        </Hero>

        <div className="relative">
          <Icon name="users" className="pointer-events-none absolute start-3.5 top-1/2 size-5 -translate-y-1/2 text-muted" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("debts.search")} className={`${inputClass} ps-11`} />
        </div>

        {loans.length > 0 && (
          <section className="flex flex-col gap-2">
            <SectionTitle>{t("debts.staffLoans")}</SectionTitle>
            <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
              {loans.map((l) => (
                <li key={l.staff_id} className="flex items-center gap-3 px-4 py-3">
                  <IconBadge name="money" tone="gold" />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{l.display_name}</p>
                    <p className="text-xs text-muted">{t("debts.kinds.loan")}</p>
                  </div>
                  <span className="font-bold tabular-nums">{formatMoney(l.open_total, t)}</span>
                  {session.shop.started && can(session.staff, "record_debt_payment") && (
                    <button type="button" onClick={() => setRepaying(l)} className="shrink-0 rounded-xl border border-border px-3 py-1.5 text-sm">
                      {t("debts.recordPayment")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="flex flex-col gap-2">
          <SectionTitle>{t("debts.customersTitle")}</SectionTitle>
          {filtered.length === 0 ? (
            <EmptyState icon="debt" title={t("debts.noneOpen")} />
          ) : (
            <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
              {filtered.map((r) => (
                <li key={r.customer_id}>
                  <Link href={`/debts/customer?id=${r.customer_id}`} className="flex items-center gap-3 px-4 py-3 active:bg-surface-2">
                    <IconBadge name="users" tone={r.overdue ? "danger" : "brand"} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{r.name ?? r.phone}</p>
                      <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                        {r.open_count > 0 && <span>{t("debts.countDebts", { count: r.open_count })}</span>}
                        {r.overdue && <Pill tone="danger">{t("debts.overdue")}</Pill>}
                        {r.credit > 0 && <Pill tone="gold">{t("debts.creditShort", { amount: formatMoney(r.credit, t) })}</Pill>}
                      </p>
                    </div>
                    {r.open_total > 0 && <span className="shrink-0 font-bold tabular-nums">{formatMoney(r.open_total, t)}</span>}
                    <Icon name="chevron" className="size-5 shrink-0 text-muted ltr:rotate-180" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        {canOpening && (
          <MenuSection title={t("home.sectionManage")}>
            <MenuRow href="/debts/opening" icon="users" title={t("home.openingDebts")} />
          </MenuSection>
        )}
      </div>

      {repaying && (
        <StaffLoanPaymentSheet
          loan={repaying}
          methods={methods}
          onClose={() => setRepaying(null)}
          onDone={() => {
            setRepaying(null);
            setVersion((v) => v + 1);
          }}
        />
      )}
    </Screen>
  );
}

// سداد سلفة بائع مالاً (من الأقدم، وبطريقة دفع؛ القسم 2.10).
function StaffLoanPaymentSheet({
  loan,
  methods,
  onClose,
  onDone,
}: {
  loan: StaffLoans;
  methods: PaymentMethod[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const [amount, setAmount] = useState(String(loan.open_total));
  const [methodId, setMethodId] = useState(defaultCash(methods));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [clientId] = useState(() => crypto.randomUUID());

  async function save() {
    const value = parseAmount(amount);
    if (!value) return setError(t("errors.invalid_amount"));
    if (value > loan.open_total) return setError(t("errors.amount_exceeds_debt"));
    setBusy(true);
    setError(null);
    try {
      const { error: rpcError } = await supabase().rpc("record_staff_loan_payment", {
        p_client_id: clientId,
        p_staff_id: loan.staff_id,
        p_amount: value,
        p_method_id: methodId,
        p_reference_no: null,
        p_note: null,
      });
      if (rpcError) return setError(errorMessage(rpcError, t));
      onDone();
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={`${t("debts.recordPayment")} · ${loan.display_name}`} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <Field label={t("debts.amount")}>
          <input dir="ltr" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputClass} />
        </Field>
        <Field label={t("debts.paidTo")}>
          <MoneyMethodSelect methods={methods} value={methodId} onChange={setMethodId} label={t("debts.paidTo")} />
        </Field>
        {error && <Alert>{error}</Alert>}
        <Button onClick={() => void save()} disabled={busy}>
          {busy ? t("common.saving") : t("common.save")}
        </Button>
      </div>
    </Sheet>
  );
}

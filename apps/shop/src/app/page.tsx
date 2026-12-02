"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { can } from "@phone-shops/core";
import { Alert, Button, Loading, Screen } from "@/components/ui";
import { InstallReminder } from "@/components/InstallGuide";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { SubscriptionNotice } from "@/components/SubscriptionNotice";
import { useI18n } from "@/i18n/I18nProvider";
import { formatMoney, formatNumber } from "@/lib/format";
import { loadBatches, loadOpeningDebts, loadPhonesInStock, prefetchOfflineData } from "@/lib/data";
import { useOnline } from "@/lib/network";
import { useOutbox } from "@/lib/offline";
import type { SessionInfo } from "@/lib/session";
import { useSession } from "@/lib/useSession";
import { loadBalances, loadProfitReport, loadTodaySummary, type Balance, type ProfitReport, type TodaySummary } from "@/lib/data";
import { todayIso } from "@/lib/format";
import { labelOf } from "@/i18n/labels";

interface Counts {
  phones: number;
  accessories: number;
  debts: number;
  debtsTotal: number;
}

function Tile({ href, title, subtitle, primary }: { href: string; title: string; subtitle?: string; primary?: boolean }) {
  return (
    <Link
      href={href}
      className={`flex min-h-20 flex-col justify-center rounded-2xl px-4 py-3 active:opacity-70 ${
        primary ? "bg-primary text-on-primary" : "border border-border bg-surface"
      }`}
    >
      <span className="text-lg font-semibold">{title}</span>
      {subtitle && <span className={`text-sm ${primary ? "opacity-90" : "text-muted"}`}>{subtitle}</span>}
    </Link>
  );
}

function useCounts(session: SessionInfo | null) {
  const [counts, setCounts] = useState<Counts | null>(null);
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    (async () => {
      try {
        const [phones, batches, debts] = await Promise.all([loadPhonesInStock(), loadBatches(), loadOpeningDebts()]);
        if (cancelled) return;
        setCounts({
          phones: phones.length,
          accessories: batches.reduce((s, b) => s + b.quantity_remaining, 0),
          debts: debts.length,
          debtsTotal: debts.reduce((s, d) => s + d.remaining, 0),
        });
      } catch {
        // تبقى الأعداد مخفية
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session]);
  return counts;
}

export default function Home() {
  const { t } = useI18n();
  const { session, logout } = useSession("app");
  const counts = useCounts(session);
  const online = useOnline();
  const outbox = useOutbox();

  // آخر نسخة مما تحتاجه العمليات بلا إنترنت (11.14)
  useEffect(() => {
    if (session?.shop.started && online) void prefetchOfflineData();
  }, [session, online]);

  if (!session) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  const started = session.shop.started;
  const staff = session.staff;
  const canOpeningDebt = can(staff, "add_opening_debt", { shopStarted: started });

  return (
    <Screen>
      <LanguageSwitcher signedIn />
      <p className="mt-6 text-muted">{session.shop.name}</p>
      <h1 className="mt-1 text-2xl font-bold">{t("home.welcome", { name: staff.display_name })}</h1>
      <p className="mt-1 text-sm text-muted">{t(`roles.${staff.role}`)}</p>

      <div className="mt-6 flex flex-col gap-3">
        <InstallReminder />
        <SubscriptionNotice session={session} />
        {!started && <Alert tone="info">{t("home.setupMode")}</Alert>}
        {started && online && can(staff, "view_reports") && <OwnerToday />}
      </div>

      {!online && started && (
        <div className="mt-6 flex flex-col gap-3">
          <Alert tone="info">{t("offline.homeHint")}</Alert>
          <div className="grid gap-3 sm:grid-cols-2">
            {can(staff, "sell") && <Tile href="/sales/new" title={t("sale.title")} primary />}
            {can(staff, "record_expense") && <Tile href="/money/expense" title={t("money.actions.expense")} />}
            {can(staff, "record_service") && <Tile href="/money/service" title={t("money.actions.service")} />}
            {can(staff, "record_debt_payment") && <Tile href="/debts" title={t("debts.title")} subtitle={t("offline.debtsHint")} />}
            <Tile href="/outbox" title={t("offline.outboxTitle")} subtitle={outbox.length ? t("offline.pendingCount", { count: outbox.length }) : undefined} />
          </div>
        </div>
      )}

      <div className={`mt-6 grid gap-3 sm:grid-cols-2 ${!online && started ? "hidden" : ""}`}>
        {started && can(staff, "sell") && <Tile href="/sales/new" title={t("sale.title")} primary />}
        {started && <Tile href="/sales" title={t("sales.title")} />}
        {started && <Tile href="/debts" title={t("debts.title")} />}
        {started && <Tile href="/money" title={t("money.title")} />}
        {started && can(staff, "buy_used") && <Tile href="/stock/buy-used" title={t("buyUsed.title")} />}
        {can(staff, "receive_stock") && (
        <Tile
          href="/stock/phones/new"
          title={started ? t("home.receivePhones") : t("home.enterPhones")}
          subtitle={counts ? t("home.phonesCount", { count: formatNumber(counts.phones) }) : undefined}
        />
        )}
        {can(staff, "receive_stock") && (
        <Tile
          href="/stock/accessories/new"
          title={started ? t("home.receiveAccessories") : t("home.enterAccessories")}
          subtitle={counts ? t("home.accessoriesCount", { count: formatNumber(counts.accessories) }) : undefined}
        />
        )}
        <Tile href="/stock" title={t("home.stock")} />
        {started && can(staff, "stock_count") && <Tile href="/stock/count" title={t("count.title")} />}
        {started && can(staff, "view_reports") && <Tile href="/profits" title={t("profits.title")} />}
        {can(staff, "view_audit_lists") && started && <Tile href="/records" title={t("records.title")} />}
        {(canOpeningDebt || !started) && (
          <Tile
            href="/debts/opening"
            title={t("home.openingDebts")}
            subtitle={
              counts
                ? t("home.debtsCount", { count: formatNumber(counts.debts), total: formatMoney(counts.debtsTotal, t) })
                : undefined
            }
          />
        )}
        {!started && can(staff, "start_shop") && <Tile href="/start" title={t("home.startWorking")} subtitle={t("home.startHint")} primary />}
        <Tile href="/settings" title={t("settings.title")} />
      </div>

      <Button variant="ghost" onClick={() => void logout()} className="mt-8">
        {t("common.signOut")}
      </Button>
    </Screen>
  );
}

// ملخص اليوم والأرصدة والأرباح للمالك (الشاشة 4)، وتنبيه «لديك N منتجات بلا تكلفة» (القسم 2.14).
function OwnerToday() {
  const { t } = useI18n();
  const [summary, setSummary] = useState<TodaySummary | null>(null);
  const [balances, setBalances] = useState<Balance[] | null>(null);
  const [profit, setProfit] = useState<ProfitReport | null>(null);

  useEffect(() => {
    let cancelled = false;
    const today = todayIso();
    Promise.all([loadTodaySummary(), loadBalances(), loadProfitReport(today, today)])
      .then(([s, b, p]) => {
        if (cancelled) return;
        setSummary(s);
        setBalances(b.filter((x) => x.is_enabled || x.expected !== 0));
        setProfit(p);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  if (!summary || !balances) return null;
  const total = balances.reduce((s, b) => s + b.expected, 0);
  const row = (label: string, value: string) => (
    <div className="flex items-center justify-between py-1">
      <span className="text-muted">{label}</span>
      <span className="font-semibold">{value}</span>
    </div>
  );

  return (
    <>
    {profit && profit.missing_cost_count > 0 && (
      <Link href="/profits/costs" className="rounded-xl border border-warning bg-warning-bg px-4 py-3 text-sm text-warning">
        ⚠ {t("profits.missingCost", { count: profit.missing_cost_count })}
      </Link>
    )}
    <section className="rounded-2xl border border-border p-4 text-sm">
      <h2 className="mb-2 text-base font-semibold">{t("today.title")}</h2>
      {row(t("today.sales", { count: summary.sales_count }), formatMoney(summary.sales_total, t))}
      {summary.returns_total > 0 && row(t("today.returns"), formatMoney(summary.returns_total, t))}
      {row(t("today.services"), formatMoney(summary.services_total, t))}
      {row(t("today.expenses"), formatMoney(summary.expenses_total, t))}
      {summary.debt_payments_total > 0 && row(t("today.debtPayments"), formatMoney(summary.debt_payments_total, t))}
      {profit && (
        <>
          <div className="my-2 border-t border-border" />
          {row(t("profits.gross"), formatMoney(profit.totals.gross, t))}
          <div className="flex items-center justify-between py-1">
            <span className="text-muted">{t("profits.net")}</span>
            <span className={`font-semibold ${profit.totals.net < 0 ? "text-danger" : ""}`}>{formatMoney(profit.totals.net, t)}</span>
          </div>
        </>
      )}
      <div className="my-2 border-t border-border" />
      <div className="flex items-center justify-between py-1 text-base">
        <span className="font-semibold">{t("money.balances")}</span>
        <span className="font-bold">{formatMoney(total, t)}</span>
      </div>
      {balances.map((b) => (
        <div key={b.payment_method_id} className="flex items-center justify-between py-0.5">
          <span className="text-muted">{labelOf(b, t, "paymentMethods")}</span>
          <span className={b.expected < 0 ? "text-danger" : ""}>{formatMoney(b.expected, t)}</span>
        </div>
      ))}
    </section>
    </>
  );
}

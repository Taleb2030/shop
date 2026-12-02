"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { can } from "@phone-shops/core";
import { DailyOps, MenuLists, OpTile } from "@/components/AppMenu";
import { Icon } from "@/components/Icon";
import { InstallReminder } from "@/components/InstallGuide";
import { SubscriptionNotice } from "@/components/SubscriptionNotice";
import { Alert, Button, Loading, Screen } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { labelOf } from "@/i18n/labels";
import {
  loadBalances,
  loadProfitReport,
  loadTodaySummary,
  prefetchOfflineData,
  type Balance,
  type ProfitReport,
  type TodaySummary,
} from "@/lib/data";
import { formatMoney, formatNumber, todayIso } from "@/lib/format";
import { useOnline } from "@/lib/network";
import { useOutbox } from "@/lib/offline";
import { useMenuCounts } from "@/lib/useCounts";
import { useSession } from "@/lib/useSession";

// الرئيسية (الشاشة 4) بتصميم سكولكا (المرحلة 12): للمالك الربح الصافي والأرصدة أولاً،
// ثم العمليات اليومية، ثم البضاعة والإدارة. بلا إنترنت: العمليات المسموحة فقط (11.14).

export default function Home() {
  const { t } = useI18n();
  const { session, logout } = useSession("app");
  const counts = useMenuCounts(session);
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

  return (
    <Screen>
      <header className="flex items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-xl bg-primary text-gold-bright">
          <Icon name="shop" className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-bold">{session.shop.name}</h1>
          <p className="truncate text-xs text-muted">
            {t("home.welcome", { name: staff.display_name })} · {t(`roles.${staff.role}`)}
          </p>
        </div>
        <Link href="/settings" aria-label={t("settings.title")} className="flex size-10 items-center justify-center rounded-xl border border-border bg-surface">
          <Icon name="gear" className="size-5" />
        </Link>
      </header>

      <div className="mt-4 flex flex-col gap-3">
        <InstallReminder />
        <SubscriptionNotice session={session} />
        {!started && <Alert tone="info">{t("home.setupMode")}</Alert>}
        {started && online && can(staff, "view_reports") && <OwnerToday />}
      </div>

      {!online && started ? (
        <div className="mt-5 flex flex-col gap-3">
          <Alert tone="info">{t("offline.homeHint")}</Alert>
          <div className="grid grid-cols-2 gap-2.5">
            {can(staff, "sell") && <OpTile href="/sales/new" icon="sale" title={t("home.newSale")} hint={t("home.newSaleHint")} primary />}
            {can(staff, "record_debt_payment") && <OpTile href="/debts" icon="debt" title={t("debts.title")} hint={t("offline.debtsHint")} />}
            {can(staff, "record_expense") && <OpTile href="/money/expense" icon="expense" title={t("money.actions.expense")} />}
            {can(staff, "record_service") && <OpTile href="/money/service" icon="service" title={t("money.actions.service")} />}
            <OpTile
              href="/outbox"
              icon="upload"
              title={t("offline.outboxTitle")}
              hint={outbox.length ? t("offline.pendingCount", { count: outbox.length }) : undefined}
            />
          </div>
        </div>
      ) : (
        <div className="mt-5 flex flex-col gap-5">
          <section className="flex flex-col gap-2">
            <h2 className="px-1 text-xs font-medium tracking-wide text-muted">{started ? t("home.sectionDaily") : t("home.sectionSetup")}</h2>
            <DailyOps session={session} counts={counts} />
          </section>
          <MenuLists session={session} counts={counts} outboxCount={outbox.length} />
        </div>
      )}

      <Button variant="ghost" onClick={() => void logout()} className="mt-6 flex items-center justify-center gap-2">
        <Icon name="logout" className="size-5" />
        {t("common.signOut")}
      </Button>
    </Screen>
  );
}

// ملخص اليوم للمالك (الشاشة 4): الربح الصافي بخط كبير، ثم الأرصدة، وتنبيه «لديك N منتجات بلا تكلفة» (القسم 2.14).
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
  const net = profit?.totals.net ?? null;

  return (
    <>
      <Link
        href="/profits"
        className="relative flex flex-col gap-2.5 overflow-hidden rounded-3xl bg-[radial-gradient(120%_140%_at_85%_0%,var(--primary-2)_0%,var(--primary)_55%,#073d1b_100%)] p-4 text-on-primary"
      >
        <span aria-hidden className="pointer-events-none absolute -bottom-16 -start-10 h-28 w-52 rounded-[50%] border-[6px] border-gold-bright opacity-35" />
        <span className="text-sm opacity-85">{t("home.netToday")}</span>
        <span className={`text-4xl font-bold tabular-nums ${net != null && net < 0 ? "text-[#ffd2cc]" : ""}`}>
          {net != null ? formatMoney(net, t) : "—"}
        </span>
        <span className="relative flex flex-wrap gap-1.5 text-xs tabular-nums">
          <span className="rounded-full bg-white/15 px-2.5 py-0.5">
            {t("today.sales", { count: summary.sales_count })} · {formatNumber(summary.sales_total)}
          </span>
          {profit && <span className="rounded-full bg-white/15 px-2.5 py-0.5">{t("profits.gross")} {formatNumber(profit.totals.gross)}</span>}
          <span className="rounded-full bg-gold-bright px-2.5 py-0.5 font-semibold text-on-gold">
            {t("today.expenses")} {formatNumber(summary.expenses_total)}
          </span>
          {summary.services_total > 0 && (
            <span className="rounded-full bg-white/15 px-2.5 py-0.5">
              {t("today.services")} {formatNumber(summary.services_total)}
            </span>
          )}
          {summary.returns_total > 0 && (
            <span className="rounded-full bg-white/15 px-2.5 py-0.5">
              {t("today.returns")} {formatNumber(summary.returns_total)}
            </span>
          )}
          {summary.debt_payments_total > 0 && (
            <span className="rounded-full bg-white/15 px-2.5 py-0.5">
              {t("today.debtPayments")} {formatNumber(summary.debt_payments_total)}
            </span>
          )}
        </span>
      </Link>

      {profit && profit.missing_cost_count > 0 && (
        <Link href="/profits/costs" className="rounded-2xl border border-warning bg-warning-bg px-4 py-3 text-sm text-warning">
          ⚠ {t("profits.missingCost", { count: profit.missing_cost_count })}
        </Link>
      )}

      <Link href="/money" className="rounded-2xl border border-border bg-surface p-4">
        <span className="mb-2 flex items-baseline justify-between">
          <span className="font-semibold">{t("money.balances")}</span>
          <span className="font-bold tabular-nums">{formatMoney(total, t)}</span>
        </span>
        <span className="grid grid-cols-2 gap-2">
          {balances.map((b) => (
            <span key={b.payment_method_id} className="rounded-xl bg-surface-2 px-3 py-2">
              <span className="block truncate text-xs text-muted">{labelOf(b, t, "paymentMethods")}</span>
              <span className={`block font-semibold tabular-nums ${b.expected < 0 ? "text-danger" : ""}`}>{formatNumber(b.expected)}</span>
            </span>
          ))}
        </span>
      </Link>
    </>
  );
}

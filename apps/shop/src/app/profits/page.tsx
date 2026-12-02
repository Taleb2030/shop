"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { MenuRow, MenuSection } from "@/components/AppMenu";
import { Icon } from "@/components/Icon";
import { ProfitChart } from "@/components/ProfitChart";
import { Alert, Loading, Screen, inputClass } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage, labelOf } from "@/i18n/labels";
import { loadProfitReport, type ProfitReport } from "@/lib/data";
import { formatMoney, formatNumber, todayIso } from "@/lib/format";
import { useSession } from "@/lib/useSession";

// الأرباح (الشاشة 10، القسم 2.14، للمالك فقط): الإجمالي والصافي معاً، والرسم البياني للصافي،
// و«مبيعات بلا تكلفة» منفصلة. الفترات: اليوم، 7 أيام، 30 يوماً، هذا الشهر، فترة مخصصة (11.11).

type Preset = "today" | "7d" | "30d" | "month" | "custom";

function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function rangeOf(preset: Preset, custom: { from: string; to: string }) {
  const today = todayIso();
  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "7d":
      return { from: addDays(today, -6), to: today };
    case "30d":
      return { from: addDays(today, -29), to: today };
    case "month":
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case "custom":
      return custom;
  }
}

export default function ProfitsPage() {
  const router = useRouter();
  const { t } = useI18n();
  const { session } = useSession("app");
  const [preset, setPreset] = useState<Preset>("7d");
  const [custom, setCustom] = useState(() => ({ from: addDays(todayIso(), -89), to: todayIso() }));
  const [report, setReport] = useState<ProfitReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (session && (!session.shop.started || !can(session.staff, "view_reports"))) router.replace("/");
  }, [session, router]);

  const range = rangeOf(preset, custom);
  const validRange = !!range.from && !!range.to && range.from <= range.to;

  useEffect(() => {
    if (!session || !validRange) return;
    let cancelled = false;
    loadProfitReport(range.from, range.to)
      .then((r) => {
        if (cancelled) return;
        setReport(r);
        setError(null);
      })
      .catch((err) => !cancelled && setError(errorMessage(err, t)));
    return () => {
      cancelled = true;
    };
  }, [session, range.from, range.to, validRange, t]);

  if (!session) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  const tot = report?.totals;
  const line = (label: string, value: number, opts: { minus?: boolean; strong?: boolean } = {}) => (
    <div
      className={`flex items-center justify-between ${
        opts.strong ? "-mx-2 my-1 rounded-xl bg-surface-2 px-2 py-2 text-base font-semibold" : "py-1.5"
      }`}
    >
      <span className={opts.strong ? "" : "text-muted"}>{label}</span>
      <span className={`tabular-nums ${value < 0 ? "text-danger" : ""}`}>
        {opts.minus && value > 0 ? "− " : ""}
        {formatMoney(value, t)}
      </span>
    </div>
  );

  return (
    <Screen>
      <AppHeader title={t("profits.title")} />

      {/* الفترات في سطر واحد يُمرَّر أفقياً */}
      <div role="tablist" className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
        {(["today", "7d", "30d", "month", "custom"] as const).map((p) => (
          <button
            key={p}
            type="button"
            role="tab"
            aria-selected={preset === p}
            onClick={() => setPreset(p)}
            className="min-h-10 shrink-0 rounded-full border border-border bg-surface px-4 text-sm aria-selected:border-primary aria-selected:bg-primary aria-selected:font-semibold aria-selected:text-on-primary"
          >
            {t(`profits.presets.${p}`)}
          </button>
        ))}
      </div>
      {preset === "custom" && (
        <div className="mb-3 grid grid-cols-2 gap-2">
          <input type="date" aria-label={t("profits.from")} value={custom.from} max={custom.to} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} className={inputClass} />
          <input type="date" aria-label={t("profits.to")} value={custom.to} min={custom.from} max={todayIso()} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} className={inputClass} />
        </div>
      )}

      {error && <Alert>{error}</Alert>}
      {!report || !tot ? (
        !error && <Loading label={t("common.loading")} />
      ) : (
        <div className="flex flex-col gap-4">
          {/* الصافي أولاً، كما في الرئيسية */}
          <section className="relative flex flex-col gap-2 overflow-hidden rounded-3xl bg-[radial-gradient(120%_140%_at_85%_0%,var(--primary-2)_0%,var(--primary)_55%,#073d1b_100%)] p-4 text-on-primary">
            <span aria-hidden className="pointer-events-none absolute -bottom-16 -start-10 h-28 w-52 rounded-[50%] border-[6px] border-gold-bright opacity-35" />
            <span className="text-sm opacity-85">{t("profits.net")} · {t(`profits.presets.${preset}`)}</span>
            <span className={`text-4xl font-bold tabular-nums ${tot.net < 0 ? "text-[#ffd2cc]" : ""}`}>{formatMoney(tot.net, t)}</span>
            <span className="relative flex flex-wrap gap-1.5 text-xs tabular-nums">
              <span className="rounded-full bg-white/15 px-2.5 py-0.5">{t("profits.gross")} {formatNumber(tot.gross)}</span>
              <span className="rounded-full bg-gold-bright px-2.5 py-0.5 font-semibold text-on-gold">
                {t("profits.expenses")} {formatNumber(tot.expenses)}
              </span>
            </span>
          </section>

          {report.missing_cost_count > 0 && (
            <Link href="/profits/costs" className="flex items-center gap-2 rounded-2xl border border-warning bg-warning-bg px-4 py-3 text-sm text-warning">
              <span aria-hidden>⚠</span>
              <span className="flex-1">{t("profits.missingCost", { count: report.missing_cost_count })}</span>
              <Icon name="chevron" className="size-4 ltr:rotate-180" />
            </Link>
          )}

          {report.series.length > 1 && (
            <section className="rounded-2xl border border-border bg-surface p-4">
              <h2 className="mb-1 font-semibold">{t("profits.chartTitle")}</h2>
              <ProfitChart points={report.series} monthly={report.granularity === "month"} />
            </section>
          )}

          <section className="rounded-2xl border border-border bg-surface p-4 text-sm">
            <h2 className="mb-2 text-base font-semibold">{t("profits.breakdown")}</h2>
            {line(t("profits.salesProfit"), tot.sales_profit)}
            {tot.returns_profit !== 0 && line(t("profits.returns"), tot.returns_profit, { minus: true })}
            {(tot.services_in > 0 || tot.services_cost > 0) && line(t("profits.services"), tot.services_in - tot.services_cost)}
            {line(t("profits.gross"), tot.gross, { strong: true })}
            {line(t("profits.expenses"), tot.expenses, { minus: true })}
            {report.expenses_by_category.map((e) => (
              <div key={`${e.code}-${e.name}`} className="flex items-center justify-between py-0.5 ps-4 text-xs text-muted">
                <span>{labelOf(e, t, "expenseCategories")}</span>
                <span className="tabular-nums">{formatMoney(e.amount, t)}</span>
              </div>
            ))}
            {tot.losses > 0 && line(t("profits.countLosses"), tot.losses, { minus: true })}
            {tot.recon_short > 0 && line(t("profits.reconShort"), tot.recon_short, { minus: true })}
            {tot.recon_surplus > 0 && line(t("profits.reconSurplus"), tot.recon_surplus)}
            {line(t("profits.net"), tot.net, { strong: true })}
          </section>

          {(tot.no_cost_sales !== 0 || tot.no_cost_items > 0) && (
            <section className="rounded-2xl border border-warning bg-surface p-4 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-semibold">{t("profits.noCostSales")}</span>
                <span className="font-semibold tabular-nums">{formatMoney(tot.no_cost_sales, t)}</span>
              </div>
              <p className="mt-1 text-muted">{t("profits.noCostHint", { count: formatNumber(tot.no_cost_items) })}</p>
            </section>
          )}
          {tot.no_cost_losses > 0 && <p className="text-sm text-warning">{t("profits.noCostLosses", { count: tot.no_cost_losses })}</p>}

          <p className="px-1 text-xs text-muted">{t("profits.excludedHint")}</p>

          <MenuSection title={t("home.sectionManage")}>
            <MenuRow href="/profits/costs" icon="money" title={t("costs.title")} />
            <MenuRow href="/records" icon="log" title={t("records.title")} />
          </MenuSection>
        </div>
      )}
    </Screen>
  );
}

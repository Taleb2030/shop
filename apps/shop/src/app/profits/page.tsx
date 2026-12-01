"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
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
    <div className={`flex items-center justify-between py-1 ${opts.strong ? "border-t border-border pt-2 text-base font-semibold" : ""}`}>
      <span className={opts.strong ? "" : "text-muted"}>{label}</span>
      <span className={value < 0 ? "text-danger" : ""}>
        {opts.minus && value > 0 ? "− " : ""}
        {formatMoney(value, t)}
      </span>
    </div>
  );

  return (
    <Screen>
      <AppHeader title={t("profits.title")} />

      <div role="tablist" className="mb-3 flex flex-wrap gap-2">
        {(["today", "7d", "30d", "month", "custom"] as const).map((p) => (
          <button
            key={p}
            type="button"
            role="tab"
            aria-selected={preset === p}
            onClick={() => setPreset(p)}
            className="min-h-10 rounded-full border border-border px-4 text-sm aria-selected:border-foreground aria-selected:bg-foreground aria-selected:text-background"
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
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-surface px-4 py-3">
              <p className="text-sm text-muted">{t("profits.gross")}</p>
              <p className={`text-xl font-bold ${tot.gross < 0 ? "text-danger" : ""}`}>{formatMoney(tot.gross, t)}</p>
            </div>
            <div className="rounded-xl bg-surface px-4 py-3">
              <p className="text-sm text-muted">{t("profits.net")}</p>
              <p className={`text-xl font-bold ${tot.net < 0 ? "text-danger" : ""}`}>{formatMoney(tot.net, t)}</p>
            </div>
          </div>

          {report.missing_cost_count > 0 && (
            <Link href="/profits/costs" className="rounded-xl border border-warning bg-warning-bg px-4 py-3 text-sm text-warning">
              ⚠ {t("profits.missingCost", { count: report.missing_cost_count })}
            </Link>
          )}

          {report.series.length > 1 && (
            <section className="rounded-xl border border-border p-4">
              <h2 className="mb-1 font-semibold">{t("profits.chartTitle")}</h2>
              <ProfitChart points={report.series} monthly={report.granularity === "month"} />
            </section>
          )}

          <section className="rounded-xl border border-border p-4 text-sm">
            <h2 className="mb-2 text-base font-semibold">{t("profits.breakdown")}</h2>
            {line(t("profits.salesProfit"), tot.sales_profit)}
            {tot.returns_profit !== 0 && line(t("profits.returns"), tot.returns_profit, { minus: true })}
            {(tot.services_in > 0 || tot.services_cost > 0) && line(t("profits.services"), tot.services_in - tot.services_cost)}
            {line(t("profits.gross"), tot.gross, { strong: true })}
            {line(t("profits.expenses"), tot.expenses, { minus: true })}
            {report.expenses_by_category.map((e) => (
              <div key={`${e.code}-${e.name}`} className="flex items-center justify-between ps-4 text-xs text-muted">
                <span>{labelOf(e, t, "expenseCategories")}</span>
                <span>{formatMoney(e.amount, t)}</span>
              </div>
            ))}
            {tot.losses > 0 && line(t("profits.countLosses"), tot.losses, { minus: true })}
            {tot.recon_short > 0 && line(t("profits.reconShort"), tot.recon_short, { minus: true })}
            {tot.recon_surplus > 0 && line(t("profits.reconSurplus"), tot.recon_surplus)}
            {line(t("profits.net"), tot.net, { strong: true })}
          </section>

          {(tot.no_cost_sales !== 0 || tot.no_cost_items > 0) && (
            <section className="rounded-xl border border-border p-4 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-semibold">{t("profits.noCostSales")}</span>
                <span className="font-semibold">{formatMoney(tot.no_cost_sales, t)}</span>
              </div>
              <p className="mt-1 text-muted">{t("profits.noCostHint", { count: formatNumber(tot.no_cost_items) })}</p>
            </section>
          )}
          {tot.no_cost_losses > 0 && <p className="text-sm text-warning">{t("profits.noCostLosses", { count: tot.no_cost_losses })}</p>}

          <p className="text-xs text-muted">{t("profits.excludedHint")}</p>

          <div className="grid grid-cols-2 gap-3">
            <Link href="/profits/costs" className="flex min-h-12 items-center justify-center rounded-xl border border-border text-center text-sm">
              {t("costs.title")}
            </Link>
            <Link href="/records" className="flex min-h-12 items-center justify-center rounded-xl border border-border text-center text-sm">
              {t("records.title")}
            </Link>
          </div>
        </div>
      )}
    </Screen>
  );
}

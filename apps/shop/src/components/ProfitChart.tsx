"use client";

import { useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { Locale } from "@/i18n/config";
import { formatMoney } from "@/lib/format";

// رسم الربح الصافي (القسم 2.14): عمود لكل يوم (أو شهر إن زادت الفترة عن 3 أشهر، 11.11).
// الربح فوق خط الصفر بالأزرق، والخسارة تحته بالأحمر: الإشارة يحملها الموضع واللون معاً.
// لمسة على العمود تُظهر قيمته، ويمكن عرض الأرقام كجدول.

export interface ChartPoint {
  period: string; // YYYY-MM-DD
  net: number;
  gross: number;
}

const W = 340;
const H = 170;
// يسار: عمود للقيم (أعلى، وصفر، وأدنى) فلا تتراكب مع الأعمدة ولا مع التواريخ
const PAD = { top: 12, bottom: 24, left: 38, right: 4 };
const MAX_BAR = 24;
const RADIUS = 4;

const INTL: Record<Locale, string> = { ar: "ar-u-nu-latn", en: "en-GB", fr: "fr-FR" };

function periodLabel(period: string, monthly: boolean, locale: Locale, long = false) {
  const d = new Date(`${period}T00:00:00Z`);
  const opts: Intl.DateTimeFormatOptions = monthly
    ? { month: long ? "long" : "short", year: "numeric", timeZone: "UTC" }
    : long
      ? { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" }
      : { day: "numeric", month: "numeric", timeZone: "UTC" };
  // علامات الاتجاه الخفية في التاريخ العربي تقلب «26/11» إلى «2611/» داخل الرسم (اتجاهه LTR)
  return new Intl.DateTimeFormat(INTL[locale], opts).format(d).replace(/[‎‏؜]/g, "");
}

function compact(n: number) {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}M`;
  if (abs >= 1_000) return `${(n / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`;
  return String(n);
}

/** عمود بطرف مستدير (4px) بعيداً عن خط الصفر، ومربع عنده. */
function barPath(x: number, w: number, y0: number, y1: number) {
  const h = Math.abs(y1 - y0);
  if (h < 0.5) return "";
  const r = Math.min(RADIUS, w / 2, h);
  if (y1 < y0) {
    return `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + r}V${y0}Z`;
  }
  return `M${x},${y0}V${y1 - r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 - r}V${y0}Z`;
}

export function ProfitChart({ points, monthly }: { points: ChartPoint[]; monthly: boolean }) {
  const { t, locale } = useI18n();
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);

  const values = points.map((p) => p.net);
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  const span = max - min || 1;
  const plotH = H - PAD.top - PAD.bottom;
  const plotW = W - PAD.left - PAD.right;
  const y = (v: number) => PAD.top + ((max - v) / span) * plotH;
  const y0 = y(0);
  const slot = plotW / points.length;
  const barW = Math.max(2, Math.min(MAX_BAR, slot * 0.7));
  const cur = active != null ? points[active] : null;

  return (
    <div>
      <div className="mb-2 min-h-10 text-sm" aria-live="polite">
        {cur ? (
          <p>
            <span className="text-muted">{periodLabel(cur.period, monthly, locale, true)}: </span>
            <span className="font-semibold">{t(cur.net < 0 ? "profits.lossOf" : "profits.profitOf", { amount: formatMoney(Math.abs(cur.net), t) })}</span>
            <span className="text-muted"> · {t("profits.gross")}: {formatMoney(cur.gross, t)}</span>
          </p>
        ) : (
          <p className="text-muted">{t("profits.tapBar")}</p>
        )}
      </div>

      <div dir="ltr" className="select-none">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="h-auto w-full"
          role="img"
          aria-label={t("profits.chartTitle")}
          onPointerLeave={() => setActive(null)}
        >
          {/* خطوط المرجع: أعلى قيمة وأدنى قيمة، وخط الصفر */}
          {max > 0 && <line x1={PAD.left} x2={W - PAD.right} y1={y(max)} y2={y(max)} className="stroke-chart-grid" strokeWidth={1} />}
          {min < 0 && <line x1={PAD.left} x2={W - PAD.right} y1={y(min)} y2={y(min)} className="stroke-chart-grid" strokeWidth={1} />}
          {max > 0 && (
            <text x={PAD.left - 6} y={y(max) + 3.5} textAnchor="end" className="fill-muted text-[10px]">{compact(max)}</text>
          )}
          {Math.abs(y0 - y(max)) >= 12 && Math.abs(y0 - y(min)) >= 12 && (
            <text x={PAD.left - 6} y={y0 + 3.5} textAnchor="end" className="fill-muted text-[10px]">0</text>
          )}
          {min < 0 && (
            <text x={PAD.left - 6} y={y(min) + 3.5} textAnchor="end" className="fill-muted text-[10px]">{compact(min)}</text>
          )}

          {points.map((p, i) => {
            const x = PAD.left + i * slot + (slot - barW) / 2;
            const d = barPath(x, barW, y0, y(p.net));
            return (
              <g key={p.period}>
                {d && (
                  <path
                    d={d}
                    className={p.net < 0 ? "fill-chart-neg" : "fill-chart-pos"}
                    opacity={active == null || active === i ? 1 : 0.45}
                  />
                )}
                {/* منطقة لمس أكبر من العمود */}
                <rect
                  x={PAD.left + i * slot}
                  y={PAD.top}
                  width={slot}
                  height={plotH}
                  fill="transparent"
                  onPointerEnter={() => setActive(i)}
                  onPointerDown={() => setActive(i)}
                >
                  <title>{`${periodLabel(p.period, monthly, locale, true)}: ${formatMoney(p.net, t)}`}</title>
                </rect>
              </g>
            );
          })}

          <line x1={PAD.left} x2={W - PAD.right} y1={y0} y2={y0} className="stroke-chart-axis" strokeWidth={1} />

          {/* أول نقطة وآخرها */}
          <text x={PAD.left} y={H - 6} className="fill-muted text-[10px]">{periodLabel(points[0].period, monthly, locale)}</text>
          {points.length > 1 && (
            <text x={W - PAD.right} y={H - 6} textAnchor="end" className="fill-muted text-[10px]">
              {periodLabel(points[points.length - 1].period, monthly, locale)}
            </text>
          )}
        </svg>
      </div>

      <button type="button" onClick={() => setTable((v) => !v)} className="mt-2 text-sm text-primary underline">
        {table ? t("profits.hideTable") : t("profits.showTable")}
      </button>
      {table && (
        <table className="mt-2 w-full text-sm">
          <thead>
            <tr className="text-muted">
              <th className="py-1 text-start font-normal">{t("profits.period")}</th>
              <th className="py-1 text-end font-normal">{t("profits.gross")}</th>
              <th className="py-1 text-end font-normal">{t("profits.net")}</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.period} className="border-t border-border">
                <td className="py-1">{periodLabel(p.period, monthly, locale, true)}</td>
                <td className="py-1 text-end">{formatMoney(p.gross, t)}</td>
                <td className={`py-1 text-end font-semibold ${p.net < 0 ? "text-danger" : ""}`}>{formatMoney(p.net, t)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

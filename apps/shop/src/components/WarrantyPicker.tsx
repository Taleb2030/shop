"use client";

import { useI18n } from "@/i18n/I18nProvider";
import { todayIso } from "@/lib/format";

// الضمان اختياري لكل منتج مباع (القسم 2.8). إن اختير: شهر، أو 3 أشهر، أو تاريخ محدد (القسم 11.6).
export type Warranty = { kind: "none" } | { kind: "months"; months: 1 | 3 } | { kind: "date"; date: string };

/** تاريخ انتهاء الضمان (YYYY-MM-DD) أو null. */
export function warrantyUntil(w: Warranty): string | null {
  if (w.kind === "none") return null;
  if (w.kind === "date") return w.date || null;
  const d = new Date();
  d.setMonth(d.getMonth() + w.months);
  return d.toISOString().slice(0, 10);
}

export function WarrantyPicker({ value, onChange }: { value: Warranty; onChange: (w: Warranty) => void }) {
  const { t } = useI18n();
  const chip = (active: boolean) =>
    `min-h-9 rounded-full border px-3 text-sm ${active ? "border-primary bg-surface-2 font-semibold text-accent" : "border-border text-muted"}`;

  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs text-muted">{t("sale.warranty")}</span>
      <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label={t("sale.warranty")}>
        <button type="button" role="radio" aria-checked={value.kind === "none"} className={chip(value.kind === "none")} onClick={() => onChange({ kind: "none" })}>
          {t("sale.noWarranty")}
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={value.kind === "months" && value.months === 1}
          className={chip(value.kind === "months" && value.months === 1)}
          onClick={() => onChange({ kind: "months", months: 1 })}
        >
          {t("sale.warranty1Month")}
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={value.kind === "months" && value.months === 3}
          className={chip(value.kind === "months" && value.months === 3)}
          onClick={() => onChange({ kind: "months", months: 3 })}
        >
          {t("sale.warranty3Months")}
        </button>
        <button type="button" role="radio" aria-checked={value.kind === "date"} className={chip(value.kind === "date")} onClick={() => onChange({ kind: "date", date: "" })}>
          {t("sale.warrantyDate")}
        </button>
        {value.kind === "date" && (
          <input
            type="date"
            min={todayIso()}
            value={value.date}
            onChange={(e) => onChange({ kind: "date", date: e.target.value })}
            aria-label={t("sale.warrantyDate")}
            className="min-h-9 rounded-xl border border-border bg-surface px-2 text-sm"
          />
        )}
      </div>
    </div>
  );
}

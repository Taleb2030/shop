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
  const on = value.kind !== "none";

  const chip = (active: boolean) =>
    `min-h-10 rounded-lg border px-3 text-sm ${active ? "border-primary bg-primary text-on-primary" : "border-border"}`;

  return (
    <div className="flex flex-col gap-2">
      <label className="flex min-h-10 items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => onChange(e.target.checked ? { kind: "months", months: 1 } : { kind: "none" })}
          className="size-5"
        />
        {t("sale.warranty")}
      </label>
      {on && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={chip(value.kind === "months" && value.months === 1)} onClick={() => onChange({ kind: "months", months: 1 })}>
            {t("sale.warranty1Month")}
          </button>
          <button type="button" className={chip(value.kind === "months" && value.months === 3)} onClick={() => onChange({ kind: "months", months: 3 })}>
            {t("sale.warranty3Months")}
          </button>
          <button type="button" className={chip(value.kind === "date")} onClick={() => onChange({ kind: "date", date: "" })}>
            {t("sale.warrantyDate")}
          </button>
          {value.kind === "date" && (
            <input
              type="date"
              min={todayIso()}
              value={value.date}
              onChange={(e) => onChange({ kind: "date", date: e.target.value })}
              className="min-h-10 rounded-lg border border-border bg-background px-2 text-sm"
            />
          )}
        </div>
      )}
    </div>
  );
}

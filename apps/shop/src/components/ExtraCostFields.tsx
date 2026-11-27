"use client";

import { useI18n } from "@/i18n/I18nProvider";
import type { PaymentMethod } from "@/lib/data";
import { parseAmount } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { MethodPicker } from "./MethodPicker";
import { Field, inputClass } from "./ui";

// تكلفة إضافية اختيارية على الهاتف (ضريبة، إصلاح، أخرى) — القسم 11.9.
// تُضاف إلى تكلفة الهاتف، ومالها يخرج من الطريقة المختارة (بعد البدء؛ في وضع الإعداد بلا حركة مال).

export const COST_KINDS = ["tax", "repair", "other"] as const;
export type CostKind = (typeof COST_KINDS)[number];

export interface ExtraCost {
  on: boolean;
  kind: CostKind;
  amount: string;
  methodId: string;
  note: string;
}

export const EMPTY_EXTRA_COST: ExtraCost = { on: false, kind: "repair", amount: "", methodId: "", note: "" };

/** رسالة خطأ إن كانت التكلفة الإضافية مفعّلة وناقصة، وإلا null. */
export function extraCostError(c: ExtraCost, started: boolean, t: (k: string) => string): string | null {
  if (!c.on) return null;
  if (!parseAmount(c.amount)) return t("errors.invalid_amount");
  if (started && !c.methodId) return t("errors.invalid_payment_method");
  return null;
}

/** يسجّل التكلفة الإضافية على هاتف أو أكثر. */
export async function saveExtraCost(phoneIds: string[], c: ExtraCost, started: boolean) {
  const { error } = await supabase().rpc("add_phone_costs", {
    p_client_id: crypto.randomUUID(),
    p_phone_ids: phoneIds,
    p_kind: c.kind,
    p_amount: parseAmount(c.amount),
    p_method_id: started ? c.methodId : null,
    p_note: c.note || null,
  });
  if (error) throw error;
}

export function ExtraCostFields({
  value,
  onChange,
  methods,
  started,
  perPhone = false,
  hideToggle = false,
}: {
  value: ExtraCost;
  onChange: (v: ExtraCost) => void;
  methods: PaymentMethod[];
  started: boolean;
  /** في إدخال مجموعة: المبلغ لكل هاتف. */
  perPhone?: boolean;
  /** نافذة «إضافة تكلفة»: الحقول ظاهرة دائماً. */
  hideToggle?: boolean;
}) {
  const { t } = useI18n();
  const set = (patch: Partial<ExtraCost>) => onChange({ ...value, ...patch });

  return (
    <div className="flex flex-col gap-3">
      {!hideToggle && (
      <label className="flex min-h-10 items-center gap-2">
        <input
          type="checkbox"
          checked={value.on}
          onChange={(e) =>
            set({ on: e.target.checked, methodId: value.methodId || methods.find((m) => m.kind === "cash" && m.is_enabled)?.id || "" })
          }
          className="size-5"
        />
        {t("extraCost.toggle")}
      </label>
      )}
      {value.on && (
        <div className="flex flex-col gap-3 rounded-xl border border-border p-3">
          <div className="grid grid-cols-3 gap-2">
            {COST_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={value.kind === k}
                onClick={() => set({ kind: k })}
                className="min-h-11 rounded-xl border border-border px-2 text-sm aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary"
              >
                {t(`extraCost.kinds.${k}`)}
              </button>
            ))}
          </div>
          <Field label={perPhone ? t("extraCost.amountPerPhone") : t("extraCost.amount")} hint={t("extraCost.hint")}>
            <input dir="ltr" inputMode="numeric" value={value.amount} onChange={(e) => set({ amount: e.target.value })} className={inputClass} />
          </Field>
          {started && (
            <Field label={t("extraCost.paidFrom")}>
              <MethodPicker methods={methods} value={value.methodId} onChange={(id) => set({ methodId: id })} />
            </Field>
          )}
          <Field label={`${t("common.note")} (${t("common.optional")})`}>
            <input value={value.note} onChange={(e) => set({ note: e.target.value })} className={inputClass} />
          </Field>
        </div>
      )}
    </div>
  );
}

"use client";

import { useI18n } from "@/i18n/I18nProvider";
import { labelOf } from "@/i18n/labels";
import type { PaymentMethod } from "@/lib/data";
import { formatMoney } from "@/lib/format";

// اختيار طريقة مالية (نقد/تطبيق)، ومعها «رصيد الزبون» عند الحاجة (القسم 11.7).
export function MethodPicker({
  methods,
  value,
  onChange,
  credit,
}: {
  methods: PaymentMethod[];
  value: string;
  onChange: (id: string) => void;
  /** رصيد الزبون إن كان يُسمح باستعماله هنا. */
  credit?: number | null;
}) {
  const { t } = useI18n();
  const shown = methods.filter(
    (m) => m.is_enabled && (m.kind === "cash" || m.kind === "app" || (m.kind === "customer_credit" && credit != null)),
  );
  return (
    <div className="flex flex-wrap gap-2">
      {shown.map((m) => (
        <button
          key={m.id}
          type="button"
          aria-pressed={value === m.id}
          onClick={() => onChange(m.id)}
          className="min-h-11 rounded-xl border border-border px-3 aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary"
        >
          {labelOf(m, t, "paymentMethods")}
          {m.kind === "customer_credit" && credit != null && <span className="ms-1 text-xs opacity-80">({formatMoney(credit, t)})</span>}
        </button>
      ))}
    </div>
  );
}

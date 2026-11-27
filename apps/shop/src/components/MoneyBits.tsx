"use client";

import { useEffect, useState } from "react";
import { can } from "@phone-shops/core";
import { useI18n } from "@/i18n/I18nProvider";
import { labelOf } from "@/i18n/labels";
import { loadBalances, type Balance, type PaymentMethod } from "@/lib/data";
import { formatMoney } from "@/lib/format";
import type { SessionInfo } from "@/lib/session";
import { Alert } from "./ui";

// أدوات مشتركة لشاشات المال (المرحلة 7).

/** الأرصدة المتوقعة للمالك فقط (القسم 2.13)؛ للبائع null. */
export function useBalances(session: SessionInfo | null, version = 0): Record<string, Balance> | null {
  const [balances, setBalances] = useState<Record<string, Balance> | null>(null);
  useEffect(() => {
    if (!session || !can(session.staff, "view_reports")) return;
    let cancelled = false;
    loadBalances()
      .then((list) => !cancelled && setBalances(Object.fromEntries(list.map((b) => [b.payment_method_id, b]))))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [session, version]);
  return balances;
}

/**
 * تحذير الرصيد السالب (قرار صاحب المشروع، 11.10): يُسمح بالعملية، لكن يُنبَّه المالك
 * إن كان الرصيد المتوقع سيصير سالباً. البائع لا يرى الأرصدة، فلا تحذير له.
 */
export function BalanceWarning({
  balances,
  methodId,
  amount,
}: {
  balances: Record<string, Balance> | null;
  methodId: string | null | undefined;
  amount: number | null | undefined;
}) {
  const { t } = useI18n();
  if (!balances || !methodId || !amount) return null;
  const b = balances[methodId];
  if (!b) return null;
  const after = b.expected - amount;
  if (after >= 0) return null;
  return <Alert>{t("money.negativeWarning", { method: labelOf(b, t, "paymentMethods"), amount: formatMoney(after, t) })}</Alert>;
}

/** قائمة اختيار طريقة مالية بسيطة (نقد/تطبيق، مفعّلة). */
export function MoneyMethodSelect({
  methods,
  value,
  onChange,
  label,
  extra,
}: {
  methods: PaymentMethod[];
  value: string;
  onChange: (id: string) => void;
  label: string;
  /** طرق إضافية غير مالية مسموحة هنا (مثل «خصم من السلفة»). */
  extra?: PaymentMethod[];
}) {
  const { t } = useI18n();
  const options = [...methods.filter((m) => m.is_enabled && (m.kind === "cash" || m.kind === "app")), ...(extra ?? [])];
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label={label}
      className="min-h-12 w-full rounded-xl border border-border bg-background px-3"
    >
      <option value="" disabled>
        {label}
      </option>
      {options.map((m) => (
        <option key={m.id} value={m.id}>
          {labelOf(m, t, "paymentMethods")}
        </option>
      ))}
    </select>
  );
}

/** الطريقة النقدية الافتراضية. */
export function defaultCash(methods: PaymentMethod[]): string {
  return methods.find((m) => m.kind === "cash" && m.is_enabled)?.id ?? methods.find((m) => m.kind === "app" && m.is_enabled)?.id ?? "";
}

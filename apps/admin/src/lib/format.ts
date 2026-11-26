import { t } from "@/i18n/t";

// أرقام لاتينية مع العربية، كما تُكتب في موريتانيا.
const dateFormat = new Intl.DateTimeFormat("ar-u-nu-latn", { dateStyle: "medium" });
const numberFormat = new Intl.NumberFormat("en-US");

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  return dateFormat.format(new Date(value));
}

/** المبالغ أعداد صحيحة بالأوقية (القسم 1). */
export function formatMoney(amount: number | null | undefined): string {
  if (amount == null) return "—";
  return t("common.currency", { amount: numberFormat.format(amount) });
}

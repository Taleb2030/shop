import { t } from "@/i18n/t";

// أرقام لاتينية مع العربية، كما تُكتب في موريتانيا.
const dateFormat = new Intl.DateTimeFormat("ar-u-nu-latn", { dateStyle: "medium" });
const dateTimeFormat = new Intl.DateTimeFormat("ar-u-nu-latn", { dateStyle: "medium", timeStyle: "short" });
const numberFormat = new Intl.NumberFormat("en-US");

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  return dateFormat.format(new Date(value));
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  return dateTimeFormat.format(new Date(value));
}

export function formatNumber(n: number | null | undefined): string {
  return n == null ? "—" : numberFormat.format(n);
}

/** المبالغ أعداد صحيحة بالأوقية (القسم 1). */
export function formatMoney(amount: number | null | undefined): string {
  if (amount == null) return "—";
  return t("common.currency", { amount: numberFormat.format(amount) });
}

/** «منذ 3 أيام» / «اليوم» / «لا نشاط». */
export function sinceText(value: string | null | undefined): string {
  if (!value) return t("time.never");
  const days = Math.floor((Date.now() - new Date(value).getTime()) / 86_400_000);
  if (days <= 0) return t("time.today");
  return t("time.daysAgo", { count: days });
}

/** «بعد 3 أيام» / «اليوم» / «منذ 2 يوم». */
export function untilText(value: string | null | undefined): string {
  if (!value) return "—";
  const days = Math.ceil((new Date(value).getTime() - Date.now()) / 86_400_000);
  if (days === 0) return t("time.today");
  return days > 0 ? t("time.inDays", { count: days }) : t("time.daysAgo", { count: -days });
}

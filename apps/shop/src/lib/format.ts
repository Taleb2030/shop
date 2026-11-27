import type { Locale } from "@/i18n/config";

// أرقام لاتينية في اللغات الثلاث، والمبالغ بفاصل الآلاف «11,000» كما في المرجع.
const numberFormat = new Intl.NumberFormat("en-US");

const INTL_LOCALE: Record<Locale, string> = {
  ar: "ar-u-nu-latn",
  en: "en-GB",
  fr: "fr-FR",
};

export function formatNumber(value: number): string {
  return numberFormat.format(value);
}

/** المبالغ أعداد صحيحة بالأوقية (القسم 1). */
export function formatMoney(amount: number | null | undefined, t: (k: string, p?: Record<string, string | number>) => string): string {
  if (amount == null) return "—";
  return t("common.currency", { amount: numberFormat.format(amount) });
}

export function formatDate(value: string | null | undefined, locale: Locale): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { dateStyle: "medium" }).format(new Date(value));
}

/** عدد صحيح ≥ 0 من خانة إدخال، أو null إن كانت فارغة. undefined = غير صالح. */
export function parseAmount(value: string): number | null | undefined {
  const v = value.trim().replace(/[,\s]/g, "");
  if (v === "") return null;
  if (!/^\d+$/.test(v)) return undefined;
  return Number(v);
}

/** تاريخ من خانة <input type="date"> إلى وقت الإدخال: اليوم = الآن (null)، وإلا منتصف ذلك اليوم. */
export function entryDateToTimestamp(date: string): string | null {
  if (!date) return null;
  const today = new Date().toISOString().slice(0, 10);
  if (date >= today) return null;
  return `${date}T12:00:00Z`;
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

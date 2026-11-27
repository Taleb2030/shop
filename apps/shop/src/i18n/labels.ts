// العناصر الافتراضية (طرق الدفع وتصنيفات المصروفات) تُحفظ برمز code وتُترجَم هنا.
// ما يضيفه المالك (أو يعيد تسميته) يُعرض باسمه كما كتبه.

interface Labelled {
  code: string | null;
  name: string | null;
}

type T = (key: string, params?: Record<string, string | number>) => string;

export function labelOf(item: Labelled, t: T, group: "paymentMethods" | "expenseCategories"): string {
  if (item.name) return item.name;
  if (item.code) return t(`${group}.${item.code}`);
  return "";
}

/**
 * رسائل أخطاء قاعدة البيانات مفاتيح ترجمة، وقد تحمل تفصيلاً بعد «:»
 * مثل «imei_in_stock: 356…» ← الترجمة مع {value}.
 */
export function errorMessage(error: unknown, t: T): string {
  const message =
    error && typeof error === "object" && "message" in error ? String((error as { message: unknown }).message) : "";
  const [rawKey, ...rest] = message.split(":");
  const key = rawKey?.trim();
  if (key) {
    const translated = t(`errors.${key}`, { value: rest.join(":").trim() });
    if (translated !== `errors.${key}`) return translated;
  }
  if (message.toLowerCase().includes("fetch")) return t("errors.network");
  return t("errors.unknown");
}

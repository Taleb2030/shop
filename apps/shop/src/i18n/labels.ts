// العناصر الافتراضية (طرق الدفع وتصنيفات المصروفات) تُحفظ برمز code وتُترجَم هنا.
// ما يضيفه المالك يُعرض باسمه كما كتبه.

interface Labelled {
  code: string | null;
  name: string | null;
}

export function labelOf(
  item: Labelled,
  t: (key: string) => string,
  group: "paymentMethods" | "expenseCategories",
): string {
  if (item.name) return item.name;
  if (item.code) return t(`${group}.${item.code}`);
  return "";
}

/** رسائل أخطاء قاعدة البيانات مفاتيح ترجمة (shop_locked، forbidden، ...). */
export function errorMessage(error: { message?: string } | null | undefined, t: (key: string) => string): string {
  const key = error?.message?.split(":")[0]?.trim();
  if (key) {
    const translated = t(`errors.${key}`);
    if (translated !== `errors.${key}`) return translated;
  }
  return t("errors.unknown");
}

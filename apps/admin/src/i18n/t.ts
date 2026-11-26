import ar from "./messages/ar.json";

// لغة اللوحة: العربية فقط (قرار صاحب المشروع، القسم 11 من المرجع).
// كل النصوص في ملفات الترجمة، لا في الكود.
const messages = ar;

type Params = Record<string, string | number>;

function lookup(key: string): string | undefined {
  let node: unknown = messages;
  for (const part of key.split(".")) {
    if (node && typeof node === "object" && part in node) {
      node = (node as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return typeof node === "string" ? node : undefined;
}

export function t(key: string, params?: Params): string {
  const text = lookup(key) ?? key;
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

/** رسالة خطأ من مفتاح (shop_locked، login_code_taken، ...). */
export function errorText(key: string | null | undefined): string {
  const k = key?.split(":")[0]?.trim();
  if (k && lookup(`errors.${k}`)) return t(`errors.${k}`);
  return t("errors.unknown");
}

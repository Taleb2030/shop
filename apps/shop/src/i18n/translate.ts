import { DEFAULT_LOCALE, MESSAGES, type Locale } from "./config";

export type Params = Record<string, string | number>;
export type Translate = (key: string, params?: Params) => string;

function lookup(messages: unknown, key: string): string | undefined {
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

function interpolate(text: string, params?: Params): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) => (name in params ? String(params[name]) : match));
}

/** مترجم للغة محددة (مثل الوصل: بلغة البائع الذي أصدره، القسم 1). */
export function translator(locale: Locale): Translate {
  return (key, params) => {
    const text = lookup(MESSAGES[locale], key) ?? lookup(MESSAGES[DEFAULT_LOCALE], key) ?? key;
    return interpolate(text, params);
  };
}

import ar from "./messages/ar.json";
import en from "./messages/en.json";
import fr from "./messages/fr.json";

// العربية افتراضية، والإنجليزية والفرنسية (القسم 1 من المرجع).
export const LOCALES = ["ar", "en", "fr"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "ar";

export const DIRECTION: Record<Locale, "rtl" | "ltr"> = {
  ar: "rtl",
  en: "ltr",
  fr: "ltr",
};

export type Messages = typeof ar;

export const MESSAGES: Record<Locale, Messages> = { ar, en, fr };

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

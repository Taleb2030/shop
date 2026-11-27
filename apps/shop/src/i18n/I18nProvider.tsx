"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { DEFAULT_LOCALE, DIRECTION, isLocale, type Locale } from "./config";
import { translator, type Translate } from "./translate";

const STORAGE_KEY = "locale";

interface I18nValue {
  locale: Locale;
  dir: "rtl" | "ltr";
  setLocale: (locale: Locale) => void;
  t: Translate;
}

const I18nContext = createContext<I18nValue | null>(null);

// اللغة المختارة محفوظة على الجهاز (localStorage)، مع نسخة في الذاكرة إن كان التخزين غير متاح.
const listeners = new Set<() => void>();
let memoryLocale: Locale | null = null;

function readSavedLocale(): Locale {
  if (memoryLocale) return memoryLocale;
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return isLocale(saved) ? saved : DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

function writeSavedLocale(next: Locale) {
  memoryLocale = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // التخزين غير متاح: اللغة تبقى للجلسة الحالية فقط.
  }
  listeners.forEach((notify) => notify());
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const locale = useSyncExternalStore(subscribe, readSavedLocale, () => DEFAULT_LOCALE);

  // الواجهة تنقلب تلقائياً بين RTL وLTR حسب اللغة.
  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = DIRECTION[locale];
  }, [locale]);

  const setLocale = useCallback((next: Locale) => writeSavedLocale(next), []);

  const t = useMemo(() => translator(locale), [locale]);

  const value = useMemo(
    () => ({ locale, dir: DIRECTION[locale], setLocale, t }),
    [locale, setLocale, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used inside <I18nProvider>");
  return ctx;
}

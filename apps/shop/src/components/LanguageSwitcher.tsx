"use client";

import { LOCALES, type Locale } from "@/i18n/config";
import { useI18n } from "@/i18n/I18nProvider";
import { supabase } from "@/lib/supabase";

// تبديل اللغة. بعد الدخول تُحفظ اللغة في حساب المستخدم فتتبعه على أي جهاز (القسم 11.4).
export function LanguageSwitcher({ signedIn = false }: { signedIn?: boolean }) {
  const { t, locale, setLocale } = useI18n();

  async function choose(next: Locale) {
    setLocale(next);
    if (signedIn) {
      try {
        await supabase().rpc("set_my_locale", { p_locale: next });
      } catch {
        // بلا إنترنت: تبقى على هذا الجهاز، وتُحفظ في المرة القادمة
      }
    }
  }

  return (
    <div role="group" aria-label={t("language.label")} className="flex gap-1 rounded-xl border border-border p-1">
      {LOCALES.map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => void choose(l)}
          aria-pressed={locale === l}
          className="min-h-10 flex-1 rounded-lg px-3 text-sm aria-pressed:bg-foreground aria-pressed:text-background"
        >
          {t(`language.${l}`)}
        </button>
      ))}
    </div>
  );
}

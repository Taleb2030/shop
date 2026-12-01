"use client";

import { can } from "@phone-shops/core";
import { ExportData } from "@/components/ExportData";
import { Button, Loading, Screen } from "@/components/ui";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { useI18n } from "@/i18n/I18nProvider";
import { useSession } from "@/lib/useSession";

// الشاشة المقفلة (القسم 2.16): المحل المنتهي أو الموقوف يدخل ويرى رسالة ورقم Mauri-Alpha.
// البيانات لا تُمس، وكل كتابة مرفوضة في قاعدة البيانات.

/** هاتف موريتاني من 8 أرقام ← +222 للاتصال وواتساب (القسم 11.3). */
function intlPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length === 8 ? `222${digits}` : digits;
}

export default function LockedPage() {
  const { t } = useI18n();
  const { session, logout } = useSession("/locked");

  if (!session) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  const phone = session.support_phone;
  const intl = phone ? intlPhone(phone) : null;

  return (
    <Screen>
      <LanguageSwitcher signedIn />
      <p className="mt-6 text-muted">{session.shop.name}</p>
      <h1 className="mt-1 text-2xl font-bold">{t("locked.title")}</h1>
      <p className="mt-4 leading-relaxed">
        {session.shop.status === "suspended" ? t("locked.suspended") : t("locked.expired")}
      </p>

      {phone && intl && (
        <div className="mt-6 flex flex-col gap-3">
          <p dir="ltr" className="text-center font-mono text-2xl font-bold">{phone}</p>
          <a
            href={`tel:+${intl}`}
            className="flex min-h-12 items-center justify-center rounded-xl bg-primary px-4 font-semibold text-on-primary"
          >
            {t("locked.call")}
          </a>
          <a
            href={`https://wa.me/${intl}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-12 items-center justify-center rounded-xl border border-border px-4"
          >
            {t("locked.whatsapp")}
          </a>
        </div>
      )}

      {/* البيانات تبقى للمالك: نسخة Excel قراءة فقط (11.12) */}
      {can(session.staff, "export_data") && (
        <section className="mt-8 rounded-xl border border-border p-4">
          <h2 className="mb-2 font-semibold">{t("export.title")}</h2>
          <ExportData />
        </section>
      )}

      <Button variant="ghost" onClick={() => void logout()} className="mt-8">
        {t("common.signOut")}
      </Button>
    </Screen>
  );
}

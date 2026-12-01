"use client";

import Link from "next/link";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { ExportData } from "@/components/ExportData";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { Loading, Screen } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { useSession } from "@/lib/useSession";

// الإعدادات (الشاشة 12، 11.12). للمالك: البائعون، وطرق الدفع، وتصنيفات المصروفات، والعامة (مدة تأخر الدين
// ونطاق الجرد)، والموديلات الخاصة، والتصدير. ولكل مستخدم: اللغة وتغيير كلمة المرور.

function Row({ href, title, hint }: { href: string; title: string; hint?: string }) {
  return (
    <li>
      <Link href={href} className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 active:opacity-70">
        <span className="min-w-0">
          <span className="block font-semibold">{title}</span>
          {hint && <span className="block text-sm text-muted">{hint}</span>}
        </span>
        <span aria-hidden className="text-muted rtl:rotate-180">›</span>
      </Link>
    </li>
  );
}

export default function SettingsPage() {
  const { t } = useI18n();
  const { session } = useSession("app");

  if (!session) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  const staff = session.staff;

  return (
    <Screen>
      <AppHeader title={t("settings.title")} />

      {(can(staff, "manage_staff") || can(staff, "manage_settings")) && (
        <ul className="mb-6 divide-y divide-border rounded-xl border border-border">
          {can(staff, "manage_staff") && <Row href="/settings/staff" title={t("settings.staff.title")} hint={t("settings.staff.hint")} />}
          {can(staff, "manage_settings") && (
            <>
              <Row href="/settings/payment-methods" title={t("settings.methods.title")} hint={t("settings.methods.hint")} />
              <Row href="/settings/expense-categories" title={t("settings.categories.title")} hint={t("settings.categories.hint")} />
              <Row href="/settings/general" title={t("settings.general.title")} hint={t("settings.general.hint")} />
              <Row href="/settings/models" title={t("settings.models.title")} hint={t("settings.models.hint")} />
            </>
          )}
        </ul>
      )}

      <section className="mb-6">
        <h2 className="mb-2 font-semibold">{t("language.label")}</h2>
        <LanguageSwitcher signedIn />
      </section>

      <ul className="mb-6 divide-y divide-border rounded-xl border border-border">
        <Row href="/settings/password" title={t("settings.password.title")} />
      </ul>

      {can(staff, "export_data") && (
        <section className="rounded-xl border border-border p-4">
          <h2 className="mb-2 font-semibold">{t("export.title")}</h2>
          <ExportData />
        </section>
      )}
    </Screen>
  );
}

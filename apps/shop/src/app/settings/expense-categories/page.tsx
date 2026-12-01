"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { SettingsList } from "@/components/SettingsList";
import { Alert, Loading, Screen } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import { loadExpenseCategories, type ExpenseCategory } from "@/lib/data";
import { useSession } from "@/lib/useSession";

// تصنيفات المصروفات (القسم 2.13): قائمة جاهزة يخفي منها المالك ويضيف إليها ويعيد تسميتها ويرتبها.

export default function ExpenseCategoriesPage() {
  const router = useRouter();
  const { t } = useI18n();
  const { session } = useSession("app");
  const [items, setItems] = useState<ExpenseCategory[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (session && !can(session.staff, "manage_settings")) router.replace("/settings");
  }, [session, router]);

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    loadExpenseCategories()
      .then((c) => !cancelled && setItems(c))
      .catch((err) => !cancelled && setError(errorMessage(err, t)));
    return () => {
      cancelled = true;
    };
  }, [session, version, t]);

  if (!session || (!items && !error)) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  return (
    <Screen>
      <AppHeader title={t("settings.categories.title")} back="/settings" />
      <p className="-mt-3 mb-4 text-sm text-muted">{t("settings.categories.explain")}</p>
      {error && <Alert>{error}</Alert>}
      {items && (
        <SettingsList
          shopId={session.shop.id}
          table="expense_categories"
          group="expenseCategories"
          items={items}
          onChanged={() => setVersion((v) => v + 1)}
        />
      )}
    </Screen>
  );
}

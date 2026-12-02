"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { Icon } from "./Icon";

// رأس الصفحات الداخلية: زر رجوع إلى الرئيسية (أو صفحة أخرى) وعنوان.
export function AppHeader({ title, back = "/", action }: { title: string; back?: string; action?: ReactNode }) {
  const { t } = useI18n();
  return (
    <header className="mb-5 flex items-center gap-3">
      <Link
        href={back}
        aria-label={t("common.back")}
        className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-border bg-surface"
      >
        <Icon name="back" className="size-5 ltr:rotate-180" />
      </Link>
      <h1 className="min-w-0 flex-1 truncate text-xl font-bold">{title}</h1>
      {action}
    </header>
  );
}

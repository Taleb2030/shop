"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useI18n } from "@/i18n/I18nProvider";

// رأس الصفحات الداخلية: زر رجوع إلى الرئيسية (أو صفحة أخرى) وعنوان.
export function AppHeader({ title, back = "/", action }: { title: string; back?: string; action?: ReactNode }) {
  const { t, dir } = useI18n();
  return (
    <header className="mb-6 flex items-center gap-3">
      <Link
        href={back}
        aria-label={t("common.back")}
        className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-border text-xl"
      >
        {dir === "rtl" ? "→" : "←"}
      </Link>
      <h1 className="min-w-0 flex-1 truncate text-xl font-bold">{title}</h1>
      {action}
    </header>
  );
}

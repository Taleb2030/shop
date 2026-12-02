"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { t } from "@/i18n/t";
import { AdminGuard, SignOutButton } from "./AdminGuard";

// إطار صفحات اللوحة: الحماية، والتنقل، والعنوان.
const NAV = [
  { href: "/", key: "nav.home" },
  { href: "/shops", key: "nav.shops" },
  { href: "/models", key: "nav.models" },
  { href: "/settings", key: "nav.settings" },
  { href: "/log", key: "nav.log" },
];

export function AdminShell({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const pathname = usePathname();
  const active = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));
  return (
    <AdminGuard>
      <div className="border-b border-border">
        <nav className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-1 px-4 py-2">
          <span className="me-3 font-bold">{t("app.name")}</span>
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              aria-current={active(n.href) ? "page" : undefined}
              className="rounded-lg px-3 py-2 text-sm text-muted aria-[current=page]:bg-surface aria-[current=page]:font-medium aria-[current=page]:text-foreground"
            >
              {t(n.key)}
            </Link>
          ))}
          <span className="ms-auto">
            <SignOutButton />
          </span>
        </nav>
      </div>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold">{title}</h1>
          {action}
        </header>
        {children}
      </main>
    </AdminGuard>
  );
}

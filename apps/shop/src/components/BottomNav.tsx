"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { can } from "@phone-shops/core";
import { useI18n } from "@/i18n/I18nProvider";
import type { SessionInfo } from "@/lib/session";
import { Icon, type IconName } from "./Icon";

// الشريط السفلي الثابت (تصميم سكولكا، المرحلة 12): الرئيسية، و«بيع» في الوسط، والديون، والمزيد.
// يظهر بعد «ابدأ العمل» في صفحات التطبيق، ويختفي في الدخول والشاشة المقفلة، وفي البيع (له شريطه).
// يقرأ آخر جلسة محفوظة في الجهاز، فلا طلب إضافي في كل صفحة.

const HIDDEN = ["/login", "/change-password", "/locked", "/start", "/sales/new", "/sales/return"];

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  const timer = window.setInterval(onChange, 2000);
  return () => {
    window.removeEventListener("storage", onChange);
    window.clearInterval(timer);
  };
}
function snapshot() {
  try {
    return localStorage.getItem("skolka-session");
  } catch {
    return null;
  }
}

function Item({ href, icon, label, active }: { href: string; icon: IconName; label: string; active: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`flex flex-col items-center gap-0.5 pt-2 text-[11px] ${active ? "font-semibold text-accent" : "text-muted"}`}
    >
      <Icon name={icon} />
      {label}
    </Link>
  );
}

export function BottomNav() {
  const { t } = useI18n();
  const pathname = usePathname();
  const raw = useSyncExternalStore(subscribe, snapshot, () => null);
  let session: SessionInfo | null = null;
  try {
    session = raw ? (JSON.parse(raw) as SessionInfo) : null;
  } catch {
    session = null;
  }
  if (!session || !session.shop.started || session.shop.locked || session.staff.must_change_password) return null;
  if (HIDDEN.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return null;

  const at = (p: string) => (p === "/" ? pathname === "/" : pathname === p || pathname.startsWith(`${p}/`));
  const canSell = can(session.staff, "sell");

  return (
    <nav
      data-bottom-nav
      aria-label={t("nav.label")}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)]"
    >
      <div className="mx-auto grid h-16 max-w-md grid-cols-4 px-2">
        <Item href="/" icon="home" label={t("nav.home")} active={at("/")} />
        {canSell ? (
          <Link href="/sales/new" className="flex flex-col items-center gap-0.5 text-[11px] font-medium">
            <span className="-mt-5 flex size-13 items-center justify-center rounded-2xl bg-primary text-gold-bright shadow-lg shadow-primary/30">
              <Icon name="scan" />
            </span>
            {t("nav.sell")}
          </Link>
        ) : (
          <Item href="/sales" icon="receipt" label={t("sales.title")} active={at("/sales")} />
        )}
        <Item href="/debts" icon="debt" label={t("debts.title")} active={at("/debts")} />
        <Item href="/more" icon="grid" label={t("nav.more")} active={at("/more")} />
      </div>
    </nav>
  );
}

"use client";

import Link from "next/link";
import { can, type Action } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { useBalances } from "@/components/MoneyBits";
import { Loading, Screen } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { labelOf } from "@/i18n/labels";
import { formatDate, formatMoney } from "@/lib/format";
import { useSession } from "@/lib/useSession";

// المال (الشاشة 8، القسم 2.13): المصروفات، والخدمات، والسلفة، وحركات المالك، ودفع المورد، والأرصدة، والمطابقة.

const ACTIONS: { href: string; key: string; action: Action }[] = [
  { href: "/money/expense", key: "expense", action: "record_expense" },
  { href: "/money/service", key: "service", action: "record_service" },
  { href: "/money/loan", key: "loan", action: "record_loan" },
  { href: "/money/owner", key: "owner", action: "owner_money_move" },
  { href: "/money/supplier", key: "supplier", action: "stock_purchase" },
  { href: "/money/reconcile", key: "reconcile", action: "reconcile" },
];

export default function MoneyPage() {
  const { t, locale } = useI18n();
  const { session } = useSession("app");
  const balances = useBalances(session);

  if (!session) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  const staff = session.staff;
  const list = balances ? Object.values(balances).filter((b) => b.is_enabled || b.expected !== 0) : null;
  const total = list?.reduce((s, b) => s + b.expected, 0) ?? 0;

  return (
    <Screen>
      <AppHeader title={t("money.title")} />

      {list && (
        <section className="mb-6 rounded-2xl border border-border p-4">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-semibold">{t("money.balances")}</h2>
            <span className="font-bold">{formatMoney(total, t)}</span>
          </div>
          <ul className="flex flex-col divide-y divide-border">
            {list.map((b) => (
              <li key={b.payment_method_id} className="flex items-center justify-between py-2">
                <div>
                  <p>{labelOf(b, t, "paymentMethods")}</p>
                  {b.last_reconciled_at && (
                    <p className="text-xs text-muted">{t("money.lastReconciled", { date: formatDate(b.last_reconciled_at, locale) })}</p>
                  )}
                </div>
                <span className={`font-semibold ${b.expected < 0 ? "text-danger" : ""}`}>{formatMoney(b.expected, t)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">{t("money.expectedHint")}</p>
        </section>
      )}

      <div className="grid grid-cols-2 gap-3">
        {ACTIONS.filter((a) => can(staff, a.action)).map((a) => (
          <Link
            key={a.href}
            href={a.href}
            className="flex min-h-20 flex-col justify-center rounded-2xl border border-border bg-surface px-4 py-3 active:opacity-70"
          >
            <span className="font-semibold">{t(`money.actions.${a.key}`)}</span>
            <span className="text-xs text-muted">{t(`money.hints.${a.key}`)}</span>
          </Link>
        ))}
      </div>

      <Link href="/money/log" className="mt-4 flex min-h-12 items-center justify-center rounded-xl border border-border">
        {t("money.log")}
      </Link>
    </Screen>
  );
}

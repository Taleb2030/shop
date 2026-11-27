"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { can } from "@phone-shops/core";
import { Alert, Button, Loading, Screen } from "@/components/ui";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { SubscriptionNotice } from "@/components/SubscriptionNotice";
import { useI18n } from "@/i18n/I18nProvider";
import { formatMoney, formatNumber } from "@/lib/format";
import { loadBatches, loadOpeningDebts, loadPhonesInStock } from "@/lib/data";
import type { SessionInfo } from "@/lib/session";
import { useSession } from "@/lib/useSession";

interface Counts {
  phones: number;
  accessories: number;
  debts: number;
  debtsTotal: number;
}

function Tile({ href, title, subtitle, primary }: { href: string; title: string; subtitle?: string; primary?: boolean }) {
  return (
    <Link
      href={href}
      className={`flex min-h-20 flex-col justify-center rounded-2xl px-4 py-3 active:opacity-70 ${
        primary ? "bg-primary text-on-primary" : "border border-border bg-surface"
      }`}
    >
      <span className="text-lg font-semibold">{title}</span>
      {subtitle && <span className={`text-sm ${primary ? "opacity-90" : "text-muted"}`}>{subtitle}</span>}
    </Link>
  );
}

function useCounts(session: SessionInfo | null) {
  const [counts, setCounts] = useState<Counts | null>(null);
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    (async () => {
      try {
        const [phones, batches, debts] = await Promise.all([loadPhonesInStock(), loadBatches(), loadOpeningDebts()]);
        if (cancelled) return;
        setCounts({
          phones: phones.length,
          accessories: batches.reduce((s, b) => s + b.quantity_remaining, 0),
          debts: debts.length,
          debtsTotal: debts.reduce((s, d) => s + d.remaining, 0),
        });
      } catch {
        // تبقى الأعداد مخفية
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session]);
  return counts;
}

export default function Home() {
  const { t } = useI18n();
  const { session, logout } = useSession("app");
  const counts = useCounts(session);

  if (!session) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  const started = session.shop.started;
  const staff = session.staff;
  const canOpeningDebt = can(staff, "add_opening_debt", { shopStarted: started });

  return (
    <Screen>
      <LanguageSwitcher signedIn />
      <p className="mt-6 text-muted">{session.shop.name}</p>
      <h1 className="mt-1 text-2xl font-bold">{t("home.welcome", { name: staff.display_name })}</h1>
      <p className="mt-1 text-sm text-muted">{t(`roles.${staff.role}`)}</p>

      <div className="mt-6 flex flex-col gap-3">
        <SubscriptionNotice session={session} />
        {!started && <Alert tone="info">{t("home.setupMode")}</Alert>}
      </div>

      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        {started && can(staff, "sell") && <Tile href="/sales/new" title={t("sale.title")} primary />}
        {started && <Tile href="/sales" title={t("sales.title")} />}
        {started && <Tile href="/debts" title={t("debts.title")} />}
        {started && can(staff, "buy_used") && <Tile href="/stock/buy-used" title={t("buyUsed.title")} />}
        {can(staff, "receive_stock") && (
        <Tile
          href="/stock/phones/new"
          title={started ? t("home.receivePhones") : t("home.enterPhones")}
          subtitle={counts ? t("home.phonesCount", { count: formatNumber(counts.phones) }) : undefined}
        />
        )}
        {can(staff, "receive_stock") && (
        <Tile
          href="/stock/accessories/new"
          title={started ? t("home.receiveAccessories") : t("home.enterAccessories")}
          subtitle={counts ? t("home.accessoriesCount", { count: formatNumber(counts.accessories) }) : undefined}
        />
        )}
        <Tile href="/stock" title={t("home.stock")} />
        {(canOpeningDebt || !started) && (
          <Tile
            href="/debts/opening"
            title={t("home.openingDebts")}
            subtitle={
              counts
                ? t("home.debtsCount", { count: formatNumber(counts.debts), total: formatMoney(counts.debtsTotal, t) })
                : undefined
            }
          />
        )}
        {!started && can(staff, "start_shop") && <Tile href="/start" title={t("home.startWorking")} subtitle={t("home.startHint")} primary />}
      </div>

      {started && <p className="mt-6 text-sm text-muted">{t("home.comingSoon")}</p>}

      <Button variant="ghost" onClick={() => void logout()} className="mt-8">
        {t("common.signOut")}
      </Button>
    </Screen>
  );
}

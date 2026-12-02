"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AdminShell } from "@/components/AdminShell";
import { Alert, Card, Loading, StatusBadge, buttonClass, type ShopStatus } from "@/components/ui";
import { errorKey, rpc } from "@/lib/api";
import { formatDate, formatMoney, formatNumber, sinceText, untilText } from "@/lib/format";
import { expiryWhatsAppUrl } from "@/lib/whatsapp";
import { errorText, t } from "@/i18n/t";

// الرئيسية (القسم 2.17): المحلات حسب الحالة، وينتهي هذا الأسبوع، وإيراد هذا الشهر، والجديدة، والخاملة.

interface Dashboard {
  by_status: Record<ShopStatus, number>;
  expiring: { id: string; name: string; owner_name: string; owner_phone: string; monthly_price: number; ends_at: string; status: ShopStatus }[];
  revenue_month: number;
  payments_month: number;
  new_month: { id: string; name: string; created_at: string; status: ShopStatus }[];
  idle: { id: string; name: string; owner_name: string; owner_phone: string; last_activity: string | null; status: ShopStatus }[];
}

const STATUSES: ShopStatus[] = ["active", "trial", "expired", "suspended"];

export default function DashboardPage() {
  const [d, setD] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    rpc<Dashboard>("admin_dashboard")
      .then((x) => !cancelled && setD(x))
      .catch((err) => !cancelled && setError(errorText(errorKey(err))));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <AdminShell
      title={t("dashboard.title")}
      action={
        <Link href="/shops/new" className={`${buttonClass.primary} flex items-center`}>
          {t("shops.create")}
        </Link>
      }
    >
      {error && <Alert>{error}</Alert>}
      {!d && !error && <Loading />}
      {d && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title={t("dashboard.byStatus")}>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {STATUSES.map((s) => (
                <Link key={s} href={`/shops?status=${s}`} className="rounded-lg border border-border p-3 text-center hover:bg-surface">
                  <p className="text-2xl font-bold">{formatNumber(Number(d.by_status[s]))}</p>
                  <p className="text-sm text-muted">{t(`status.${s}`)}</p>
                </Link>
              ))}
            </div>
          </Card>

          <Card title={t("dashboard.revenue")}>
            <p className="text-3xl font-bold">{formatMoney(Number(d.revenue_month))}</p>
            <p className="mt-1 text-sm text-muted">{t("dashboard.paymentsCount", { count: formatNumber(Number(d.payments_month)) })}</p>
          </Card>

          <Card title={t("dashboard.expiring", { count: d.expiring.length })}>
            {d.expiring.length === 0 ? (
              <p className="text-sm text-muted">{t("dashboard.noneExpiring")}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {d.expiring.map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-3 py-2">
                    <Link href={`/shops/view?id=${s.id}`} className="min-w-0">
                      <p className="truncate font-medium">{s.name}</p>
                      <p className="text-sm text-muted">
                        {s.owner_name} · {formatDate(s.ends_at)} ({untilText(s.ends_at)})
                      </p>
                    </Link>
                    <a href={expiryWhatsAppUrl(s)} target="_blank" rel="noopener noreferrer" className={`${buttonClass.small} shrink-0 border-success text-success`}>
                      {t("dashboard.whatsapp")}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title={t("dashboard.idle", { count: d.idle.length })}>
            <p className="-mt-2 mb-2 text-xs text-muted">{t("dashboard.idleHint")}</p>
            {d.idle.length === 0 ? (
              <p className="text-sm text-muted">{t("dashboard.noneIdle")}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {d.idle.map((s) => (
                  <li key={s.id} className="py-2">
                    <Link href={`/shops/view?id=${s.id}`} className="flex items-center justify-between gap-3">
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{s.name}</span>
                        <span className="block text-sm text-muted">{t("shops.lastActivity")}: {sinceText(s.last_activity)}</span>
                      </span>
                      <StatusBadge status={s.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title={t("dashboard.newThisMonth", { count: d.new_month.length })}>
            {d.new_month.length === 0 ? (
              <p className="text-sm text-muted">{t("dashboard.noneNew")}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {d.new_month.map((s) => (
                  <li key={s.id} className="py-2">
                    <Link href={`/shops/view?id=${s.id}`} className="flex items-center justify-between gap-3">
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{s.name}</span>
                        <span className="block text-sm text-muted">{formatDate(s.created_at)}</span>
                      </span>
                      <StatusBadge status={s.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </AdminShell>
  );
}

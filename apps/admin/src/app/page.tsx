"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AdminGuard, SignOutButton } from "@/components/AdminGuard";
import { supabase } from "@/lib/supabase";
import { formatDate, formatMoney } from "@/lib/format";
import { errorText, t } from "@/i18n/t";

type ShopStatus = "trial" | "active" | "expired" | "suspended";

interface ShopRow {
  id: string;
  name: string;
  login_code: string;
  owner_name: string;
  owner_phone: string;
  city: string | null;
  status: ShopStatus;
  trial_ends_at: string;
  paid_until: string | null;
  monthly_price: number;
  created_at: string;
}

const STATUS_STYLE: Record<ShopStatus, string> = {
  active: "bg-success-bg text-success",
  trial: "bg-warning-bg text-warning",
  expired: "bg-danger-bg text-danger",
  suspended: "bg-surface text-muted",
};

// قائمة بسيطة للمحلات (المرحلة 2). البحث والتصفية وصفحة المحل في المرحلة 10.
function ShopList() {
  const [shops, setShops] = useState<ShopRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data, error: rpcError } = await supabase().rpc("admin_shops");
      if (cancelled) return;
      if (rpcError) setError(errorText(rpcError.message));
      else setShops((data ?? []) as ShopRow[]);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return <p role="alert" className="rounded-lg bg-danger-bg px-3 py-2 text-danger">{error}</p>;
  }
  if (!shops) return <p className="text-muted">{t("common.loading")}</p>;
  if (shops.length === 0) return <p className="text-muted">{t("shops.empty")}</p>;

  return (
    <>
      <p className="text-sm text-muted">{t("shops.count", { count: shops.length })}</p>
      <ul className="mt-3 grid gap-3 md:grid-cols-2">
        {shops.map((s) => (
          <li key={s.id} className="rounded-xl border border-border p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="truncate text-lg font-bold">{s.name}</h2>
                <p className="text-sm text-muted">
                  {t("shops.loginCode")}: <span dir="ltr" className="font-mono">{s.login_code}</span>
                </p>
              </div>
              <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${STATUS_STYLE[s.status]}`}>
                {t(`status.${s.status}`)}
              </span>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <div>
                <dt className="text-muted">{t("shops.owner")}</dt>
                <dd>
                  {s.owner_name} · <span dir="ltr">{s.owner_phone}</span>
                </dd>
              </div>
              <div>
                <dt className="text-muted">{t("shops.city")}</dt>
                <dd>{s.city ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-muted">{s.paid_until ? t("shops.paidUntil") : t("shops.trialEnds")}</dt>
                <dd>{formatDate(s.paid_until ?? s.trial_ends_at)}</dd>
              </div>
              <div>
                <dt className="text-muted">{t("shops.monthlyPrice")}</dt>
                <dd>{formatMoney(s.monthly_price)}</dd>
              </div>
              <div>
                <dt className="text-muted">{t("shops.createdAt")}</dt>
                <dd>{formatDate(s.created_at)}</dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}

export default function Home() {
  return (
    <AdminGuard>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-muted">{t("app.name")}</p>
            <h1 className="text-2xl font-bold">{t("shops.title")}</h1>
          </div>
          <div className="flex gap-2">
            <Link
              href="/shops/new"
              className="flex min-h-11 items-center rounded-lg bg-foreground px-4 font-medium text-background"
            >
              {t("shops.create")}
            </Link>
            <SignOutButton />
          </div>
        </header>
        <section className="mt-6">
          <ShopList />
        </section>
      </main>
    </AdminGuard>
  );
}

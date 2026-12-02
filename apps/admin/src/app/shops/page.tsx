"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { AdminShell } from "@/components/AdminShell";
import { Alert, Loading, StatusBadge, buttonClass, inputClass, type ShopStatus } from "@/components/ui";
import { errorKey, rpc } from "@/lib/api";
import { formatDate, formatMoney, sinceText } from "@/lib/format";
import { errorText, t } from "@/i18n/t";

// قائمة المحلات مع البحث والتصفية حسب الحالة (القسم 6، اللوحة 3).

interface ShopRow {
  id: string;
  name: string;
  login_code: string;
  owner_name: string;
  owner_phone: string;
  city: string | null;
  status: ShopStatus;
  ends_at: string;
  monthly_price: number;
  created_at: string;
  started: boolean;
  staff_count: number;
  last_activity: string | null;
  deletion_requested_at: string | null;
}

const FILTERS: ("all" | ShopStatus)[] = ["all", "active", "trial", "expired", "suspended"];

function ShopList() {
  const router = useRouter();
  const params = useSearchParams();
  const status = (params.get("status") ?? "all") as "all" | ShopStatus;
  const [shops, setShops] = useState<ShopRow[] | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    rpc<ShopRow[]>("admin_shops")
      .then((x) => !cancelled && setShops(x ?? []))
      .catch((err) => !cancelled && setError(errorText(errorKey(err))));
    return () => {
      cancelled = true;
    };
  }, []);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (shops ?? []).filter(
      (s) =>
        (status === "all" || s.status === status) &&
        (!q || [s.name, s.login_code, s.owner_name, s.owner_phone, s.city ?? ""].some((v) => v.toLowerCase().includes(q))),
    );
  }, [shops, query, status]);

  if (error) return <Alert>{error}</Alert>;
  if (!shops) return <Loading />;

  return (
    <>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("shops.search")} className={`${inputClass} sm:max-w-xs`} />
        <div role="tablist" className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={status === f}
              onClick={() => router.replace(f === "all" ? "/shops" : `/shops?status=${f}`)}
              className="min-h-9 rounded-full border border-border px-3 text-sm aria-selected:border-foreground aria-selected:bg-foreground aria-selected:text-background"
            >
              {f === "all" ? t("shops.all") : t(`status.${f}`)} ({shops.filter((s) => f === "all" || s.status === f).length})
            </button>
          ))}
        </div>
      </div>
      {list.length === 0 ? (
        <p className="text-muted">{shops.length === 0 ? t("shops.empty") : t("shops.noMatch")}</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {list.map((s) => (
            <li key={s.id}>
              <Link href={`/shops/view?id=${s.id}`} className="block rounded-xl border border-border p-4 hover:bg-surface">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate text-lg font-bold">{s.name}</h2>
                    <p className="text-sm text-muted">
                      <span dir="ltr" className="font-mono">{s.login_code}</span> · {s.owner_name} · <span dir="ltr">{s.owner_phone}</span>
                    </p>
                  </div>
                  <StatusBadge status={s.status} />
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                  <dt className="text-muted">{t("shops.endsAt")}</dt>
                  <dd>{formatDate(s.ends_at)}</dd>
                  <dt className="text-muted">{t("shops.lastActivity")}</dt>
                  <dd>{sinceText(s.last_activity)}</dd>
                  <dt className="text-muted">{t("shops.staffCount")}</dt>
                  <dd>{s.staff_count}</dd>
                  <dt className="text-muted">{t("shops.monthlyPrice")}</dt>
                  <dd>{formatMoney(s.monthly_price)}</dd>
                </dl>
                {!s.started && <p className="mt-2 text-xs text-muted">{t("shops.setupMode")}</p>}
                {s.deletion_requested_at && <p className="mt-2 text-xs font-medium text-danger">{t("shops.deletionRequested")}</p>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export default function ShopsPage() {
  return (
    <AdminShell
      title={t("shops.title")}
      action={
        <Link href="/shops/new" className={`${buttonClass.primary} flex items-center`}>
          {t("shops.create")}
        </Link>
      }
    >
      <Suspense fallback={<Loading />}>
        <ShopList />
      </Suspense>
    </AdminShell>
  );
}

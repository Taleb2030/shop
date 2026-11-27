"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { Alert, Loading, Screen, inputClass } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import { loadDebtsOverview, type DebtOverviewRow } from "@/lib/data";
import { formatMoney } from "@/lib/format";
import { useSession } from "@/lib/useSession";

// الديون حسب الزبون (الشاشة 7، القسم 2.10): المتأخر مميز، ومعه رصيد الزبون (القسم 11.7).

export default function DebtsPage() {
  const { t } = useI18n();
  const { session } = useSession("app");
  const [rows, setRows] = useState<DebtOverviewRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    loadDebtsOverview()
      .then((r) => !cancelled && setRows(r))
      .catch((err) => !cancelled && setError(errorMessage(err, t)));
    return () => {
      cancelled = true;
    };
  }, [session, t]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!rows) return [];
    return q ? rows.filter((r) => `${r.name ?? ""} ${r.phone ?? ""}`.toLowerCase().includes(q)) : rows;
  }, [rows, query]);

  if (!session || (!rows && !error)) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  const total = (rows ?? []).reduce((s, r) => s + r.open_total, 0);
  const lateCount = (rows ?? []).filter((r) => r.overdue).length;
  const canOpening = can(session.staff, "add_opening_debt", { shopStarted: session.shop.started });

  return (
    <Screen>
      <AppHeader title={t("debts.title")} />
      {error && <Alert>{error}</Alert>}

      <div className="mb-4 grid grid-cols-2 gap-3">
        <div className="rounded-xl bg-surface px-4 py-3">
          <p className="text-sm text-muted">{t("debts.totalOpen")}</p>
          <p className="text-lg font-bold">{formatMoney(total, t)}</p>
        </div>
        <div className={`rounded-xl px-4 py-3 ${lateCount ? "bg-danger-bg text-danger" : "bg-surface"}`}>
          <p className="text-sm opacity-80">{t("debts.overdueCustomers")}</p>
          <p className="text-lg font-bold">{lateCount}</p>
        </div>
      </div>

      <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("debts.search")} className={`${inputClass} mb-3`} />

      {canOpening && (
        <Link href="/debts/opening" className="mb-4 block text-sm text-primary underline">
          {t("home.openingDebts")}
        </Link>
      )}

      {filtered.length === 0 ? (
        <p className="text-muted">{t("debts.noneOpen")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {filtered.map((r) => (
            <li key={r.customer_id}>
              <Link
                href={`/debts/customer?id=${r.customer_id}`}
                className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 active:opacity-70 ${
                  r.overdue ? "border-danger bg-danger-bg" : "border-border"
                }`}
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold">{r.name ?? r.phone}</p>
                  <p className="text-sm text-muted">
                    {r.open_count > 0 && t("debts.countDebts", { count: r.open_count })}
                    {r.overdue && <span className="ms-2 font-semibold text-danger">{t("debts.overdue")}</span>}
                    {r.credit > 0 && <span className="ms-2 text-primary">{t("debts.creditShort", { amount: formatMoney(r.credit, t) })}</span>}
                  </p>
                </div>
                {r.open_total > 0 && <span className="shrink-0 font-bold">{formatMoney(r.open_total, t)}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Screen>
  );
}

"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AppHeader } from "@/components/AppHeader";
import { Alert, Loading, Screen } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import { formatMoney } from "@/lib/format";
import { receiptNumber } from "@/lib/receipt";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/useSession";

// آخر المبيعات: لإعادة فتح الوصل ومشاركته (القسم 11.6). بلا تكلفة.

interface SaleRow {
  id: string;
  receipt_no: number;
  sold_at: string;
  total: number;
  status: "completed" | "partially_returned" | "returned" | "voided";
  staff_name: string;
  customer_name: string | null;
  customer_phone: string | null;
  items_count: number;
}

const INTL: Record<string, string> = { ar: "ar-u-nu-latn", en: "en-GB", fr: "fr-FR" };

export default function RecentSalesPage() {
  const { t, locale } = useI18n();
  const { session } = useSession("app");
  const [sales, setSales] = useState<SaleRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    (async () => {
      const { data, error: rpcError } = await supabase().rpc("recent_sales", { p_limit: 100 });
      if (cancelled) return;
      if (rpcError) setError(errorMessage(rpcError, t));
      else setSales((data ?? []) as SaleRow[]);
    })();
    return () => {
      cancelled = true;
    };
  }, [session, t]);

  if (!session || (!sales && !error)) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  const when = (v: string) => new Intl.DateTimeFormat(INTL[locale], { dateStyle: "short", timeStyle: "short" }).format(new Date(v));

  return (
    <Screen>
      <AppHeader title={t("sales.title")} />
      <Link href="/sales/new" className="mb-4 flex min-h-12 items-center justify-center rounded-xl bg-primary font-semibold text-on-primary">
        {t("sale.newSale")}
      </Link>
      {error && <Alert>{error}</Alert>}
      {sales && sales.length === 0 && <p className="text-muted">{t("sales.none")}</p>}
      <ul className="flex flex-col gap-2">
        {sales?.map((s) => (
          <li key={s.id}>
            <Link href={`/sales/receipt?id=${s.id}`} className="flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 active:opacity-70">
              <div className="min-w-0">
                <p className="font-semibold">
                  {t("receipt.number", { no: receiptNumber(s.receipt_no) })}
                  {s.status !== "completed" && <span className="ms-2 text-xs text-warning">{t(`receipt.status.${s.status}`)}</span>}
                </p>
                <p className="truncate text-sm text-muted">
                  {when(s.sold_at)} · {s.staff_name}
                  {(s.customer_name || s.customer_phone) && ` · ${s.customer_name ?? s.customer_phone}`}
                </p>
              </div>
              <span className="shrink-0 font-semibold">{formatMoney(s.total, t)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Screen>
  );
}

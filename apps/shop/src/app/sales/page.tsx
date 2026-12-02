"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AppHeader } from "@/components/AppHeader";
import { EmptyState, IconBadge, Pill, SectionTitle } from "@/components/design";
import { Icon } from "@/components/Icon";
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
  // «اليوم» و«أمس» تُحسب مرة عند فتح الصفحة
  const [[today, yesterday]] = useState(() => {
    const now = Date.now();
    return [new Date(now).toISOString().slice(0, 10), new Date(now - 86_400_000).toISOString().slice(0, 10)] as const;
  });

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

  const time = (v: string) => new Intl.DateTimeFormat(INTL[locale], { timeStyle: "short" }).format(new Date(v));
  const dayKey = (v: string) => v.slice(0, 10);
  const dayLabel = (d: string) =>
    d === today
      ? t("money.ranges.today")
      : d === yesterday
        ? t("money.ranges.yesterday")
        : new Intl.DateTimeFormat(INTL[locale], { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
  const groups: { day: string; items: SaleRow[] }[] = [];
  for (const sale of sales ?? []) {
    const d = dayKey(sale.sold_at);
    if (groups.at(-1)?.day !== d) groups.push({ day: d, items: [] });
    groups.at(-1)!.items.push(sale);
  }
  const tone = (st: SaleRow["status"]) => (st === "voided" ? "danger" : st === "completed" ? "ok" : "warn");

  return (
    <Screen>
      <AppHeader
        title={t("sales.title")}
        action={
          <Link href="/sales/new" className="flex min-h-11 items-center gap-1.5 rounded-xl bg-primary px-3.5 text-sm font-semibold text-on-primary">
            <Icon name="sale" className="size-5" />
            {t("nav.sell")}
          </Link>
        }
      />
      {error && <Alert>{error}</Alert>}
      {sales && sales.length === 0 && (
        <EmptyState
          icon="receipt"
          title={t("sales.none")}
          action={
            <Link href="/sales/new" className="mt-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-on-primary">
              {t("home.newSale")}
            </Link>
          }
        />
      )}
      <div className="flex flex-col gap-5">
        {groups.map((g) => (
          <section key={g.day} className="flex flex-col gap-2">
            <SectionTitle>
              {dayLabel(g.day)} · {formatMoney(g.items.filter((x) => x.status !== "voided").reduce((a, x) => a + x.total, 0), t)}
            </SectionTitle>
            <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
              {g.items.map((sale) => (
                <li key={sale.id}>
                  <Link href={`/sales/receipt?id=${sale.id}`} className="flex items-center gap-3 px-4 py-3 active:bg-surface-2">
                    <IconBadge name="receipt" tone={sale.status === "voided" ? "muted" : "brand"} />
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-x-2 font-semibold">
                        {t("receipt.number", { no: receiptNumber(sale.receipt_no) })}
                        {sale.status !== "completed" && <Pill tone={tone(sale.status)}>{t(`receipt.status.${sale.status}`)}</Pill>}
                      </p>
                      <p className="truncate text-xs text-muted">
                        {time(sale.sold_at)} · {sale.staff_name}
                        {(sale.customer_name || sale.customer_phone) && ` · ${sale.customer_name ?? sale.customer_phone}`}
                      </p>
                    </div>
                    <span className={`shrink-0 font-semibold tabular-nums ${sale.status === "voided" ? "text-muted line-through" : ""}`}>
                      {formatMoney(sale.total, t)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Screen>
  );
}

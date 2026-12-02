"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { MenuCounts } from "@/components/AppMenu";
import { loadBatches, loadOpeningDebts, loadPhonesInStock } from "./data";
import { formatMoney } from "./format";
import type { SessionInfo } from "./session";

/** أعداد القوائم: الهواتف، وقطع الإكسسوارات، والديون الافتتاحية. */
export function useMenuCounts(session: SessionInfo | null): MenuCounts | null {
  const { t } = useI18n();
  const [counts, setCounts] = useState<MenuCounts | null>(null);
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    Promise.all([loadPhonesInStock(), loadBatches(), loadOpeningDebts()])
      .then(([phones, batches, debts]) => {
        if (cancelled) return;
        setCounts({
          phones: phones.length,
          accessories: batches.reduce((s, b) => s + b.quantity_remaining, 0),
          debts: debts.length,
          debtsTotal: formatMoney(debts.reduce((s, d) => s + d.remaining, 0), t),
        });
      })
      .catch(() => {
        // تبقى الأعداد مخفية
      });
    return () => {
      cancelled = true;
    };
  }, [session, t]);
  return counts;
}

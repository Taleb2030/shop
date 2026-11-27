"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { Alert, Loading, Screen } from "@/components/ui";
import { VoidSheet } from "@/components/VoidSheet";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage, labelOf } from "@/i18n/labels";
import { loadMoneyLog, type MoneyLogRow } from "@/lib/data";
import { formatMoney, todayIso } from "@/lib/format";
import { receiptNumber } from "@/lib/receipt";
import { useSession } from "@/lib/useSession";

// سجل المال: المالك يرى كل الحركات، والبائع حركاته هو (القسم 11.1). الإلغاء لمن يحق له (القسم 2.12).

type Range = "today" | "yesterday" | "week";

// تُلغى من هنا. حركات البيعة تُلغى من الوصل، وتكلفة الهاتف من «البضاعة».
const VOIDABLE = new Set([
  "expense", "service", "service_cost", "loan", "transfer", "owner_withdrawal", "owner_deposit",
  "stock_purchase", "reconciliation", "debt_payment", "customer_deposit", "customer_withdrawal", "used_phone_purchase",
]);

const INTL: Record<string, string> = { ar: "ar-u-nu-latn", en: "en-GB", fr: "fr-FR" };

function rangeDates(r: Range): [string, string] {
  const day = (offset: number) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return d.toISOString().slice(0, 10);
  };
  if (r === "today") return [todayIso(), todayIso()];
  if (r === "yesterday") return [day(-1), day(-1)];
  return [day(-6), todayIso()];
}

export default function MoneyLogPage() {
  const { t, locale } = useI18n();
  const { session } = useSession("app");
  const [range, setRange] = useState<Range>("today");
  const [rows, setRows] = useState<MoneyLogRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [voiding, setVoiding] = useState<MoneyLogRow | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    const [from, to] = rangeDates(range);
    loadMoneyLog(from, to)
      .then((r) => !cancelled && setRows(r))
      .catch((err) => !cancelled && setError(errorMessage(err, t)));
    return () => {
      cancelled = true;
    };
  }, [session, range, version, t]);

  // طرف «الدخول» في التحويل يُعرض مع طرف «الخروج» في سطر واحد
  const shown = useMemo(() => (rows ?? []).filter((r) => !(r.type === "transfer" && r.direction === "in")), [rows]);
  const transferTarget = (r: MoneyLogRow) => rows?.find((x) => x.transfer_group_id === r.transfer_group_id && x.direction === "in");

  if (!session) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  const time = (v: string) => new Intl.DateTimeFormat(INTL[locale], { dateStyle: "short", timeStyle: "short" }).format(new Date(v));

  return (
    <Screen>
      <AppHeader title={t("money.log")} back="/money" />
      <div role="tablist" className="mb-4 grid grid-cols-3 gap-1 rounded-xl border border-border p-1">
        {(["today", "yesterday", "week"] as const).map((r) => (
          <button
            key={r}
            role="tab"
            type="button"
            aria-selected={range === r}
            onClick={() => setRange(r)}
            className="min-h-10 rounded-lg text-sm aria-selected:bg-foreground aria-selected:text-background"
          >
            {t(`money.ranges.${r}`)}
          </button>
        ))}
      </div>
      {error && <Alert>{error}</Alert>}
      {!rows ? (
        <Loading label={t("common.loading")} />
      ) : shown.length === 0 ? (
        <p className="text-muted">{t("money.noMoves")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {shown.map((r) => {
            const canVoid =
              !r.voided_at &&
              VOIDABLE.has(r.type) &&
              !r.sale_id &&
              can(session.staff, "void", { createdBy: r.staff_id, createdAt: r.created_at });
            const target = r.type === "transfer" ? transferTarget(r) : null;
            const detail = [
              r.category_code || r.category_name ? labelOf({ code: r.category_code, name: r.category_name }, t, "expenseCategories") : null,
              r.subject_name,
              r.customer_name,
              r.note,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <li key={r.id} className={`rounded-xl border border-border px-4 py-3 text-sm ${r.voided_at ? "opacity-60" : ""}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{t(`money.types.${r.type}`)}</span>
                  <span className={`font-semibold ${r.voided_at ? "line-through" : r.direction === "in" ? "text-primary" : ""}`}>
                    {r.direction === "in" ? "+" : "−"}
                    {formatMoney(r.amount, t)}
                  </span>
                </div>
                <p className="text-muted">
                  {time(r.created_at)} · {labelOf({ code: r.method_code, name: r.method_name }, t, "paymentMethods")}
                  {target && ` → ${labelOf({ code: target.method_code, name: target.method_name }, t, "paymentMethods")}`} · {r.staff_name}
                </p>
                {detail && <p className="text-muted">{detail}</p>}
                {r.receipt_no != null && r.sale_id && (
                  <Link href={`/sales/receipt?id=${r.sale_id}`} className="text-primary underline">
                    {t("receipt.number", { no: receiptNumber(r.receipt_no) })}
                  </Link>
                )}
                {r.voided_at && <p className="text-danger">{t("void.voidedBecause", { reason: r.void_reason ?? "" })}</p>}
                {canVoid && (
                  <button type="button" onClick={() => setVoiding(r)} className="mt-1 text-danger underline">
                    {t("void.action")}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {voiding && (
        <VoidSheet
          title={t("void.title")}
          description={t("void.transactionHint", { type: t(`money.types.${voiding.type}`), amount: formatMoney(voiding.amount, t) })}
          rpc="void_transaction"
          args={{ p_transaction_id: voiding.id }}
          onClose={() => setVoiding(null)}
          onDone={() => {
            setVoiding(null);
            setVersion((v) => v + 1);
          }}
        />
      )}
    </Screen>
  );
}

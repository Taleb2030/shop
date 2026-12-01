"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { Alert, Loading, Screen } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage, labelOf } from "@/i18n/labels";
import { loadAuditList, type AuditKind } from "@/lib/data";
import { formatMoney, formatNumber } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/useSession";

// السجلات (الشاشة 11، للمالك): المرتجعات، والإلغاءات، وتعديلات التكلفة، والجرد والخسائر.

interface ReturnRow {
  id: string;
  created_at: string;
  staff_name: string;
  sale_id: string;
  receipt_no: number;
  return_value: number;
  debt_cancelled: number;
  refund_amount: number;
  refund_method_code: string | null;
  refund_method_name: string | null;
  trade_in_returned: boolean;
  note: string | null;
  voided_at: string | null;
  void_reason: string | null;
  items: { label: string; imei: string | null; quantity: number; amount: number }[];
}

interface VoidRow {
  kind: "sale" | "return" | "transaction" | "phone_cost";
  id: string;
  receipt_no?: number;
  type?: string;
  amount: number;
  method_code?: string | null;
  method_name?: string | null;
  category_code?: string | null;
  category_name?: string | null;
  cost_kind?: string;
  imei?: string;
  label?: string;
  created_at: string;
  staff_name: string;
  voided_at: string;
  voided_by_name: string;
  void_reason: string;
}

interface CostEditRow {
  id: string;
  edited_at: string;
  staff_name: string;
  old_cost: number | null;
  new_cost: number;
  kind: "phone" | "batch";
  label: string;
  imei: string | null;
  batch_received_at: string | null;
}

interface CountRow {
  id: string;
  created_at: string;
  staff_name: string;
  note: string | null;
  loss: number;
  details: {
    count_phones: boolean;
    phones_expected: number;
    phones_matched: number;
    phones_missing: number;
    extra_imeis: string[];
    accessories_short: number;
    accessory_extras: { name: string; quantity: number }[];
  };
  items: {
    id: string;
    kind: "phone" | "accessory";
    label: string;
    imei: string | null;
    quantity: number;
    cost: number | null;
    found_at: string | null;
    found_by_name: string | null;
    phone_status: string | null;
  }[];
}

const TABS: AuditKind[] = ["returns", "voids", "cost_edits", "counts"];

function useDateTime() {
  const { locale } = useI18n();
  const fmt = new Intl.DateTimeFormat(locale === "ar" ? "ar-u-nu-latn" : locale === "fr" ? "fr-FR" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (v: string | null | undefined) => (v ? fmt.format(new Date(v)) : "—");
}

export default function RecordsPage() {
  const router = useRouter();
  const { t } = useI18n();
  const { session } = useSession("app");
  const [tab, setTab] = useState<AuditKind>("returns");
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (session && !can(session.staff, "view_audit_lists")) router.replace("/");
  }, [session, router]);

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    loadAuditList(tab)
      .then((r) => {
        if (cancelled) return;
        setRows(r);
        setError(null);
      })
      .catch((err) => !cancelled && setError(errorMessage(err, t)));
    return () => {
      cancelled = true;
    };
  }, [session, tab, version, t]);

  if (!session) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  return (
    <Screen>
      <AppHeader title={t("records.title")} />
      <div role="tablist" className="mb-4 grid grid-cols-2 gap-1 rounded-xl border border-border p-1 sm:grid-cols-4">
        {TABS.map((k) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={tab === k}
            onClick={() => {
              setRows(null);
              setTab(k);
            }}
            className="min-h-10 rounded-lg text-sm aria-selected:bg-foreground aria-selected:text-background"
          >
            {t(`records.tabs.${k}`)}
          </button>
        ))}
      </div>
      {error && <Alert>{error}</Alert>}
      {!rows ? (
        !error && <Loading label={t("common.loading")} />
      ) : rows.length === 0 ? (
        <p className="text-muted">{t("records.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {tab === "returns" && (rows as unknown as ReturnRow[]).map((r) => <ReturnItem key={r.id} r={r} />)}
          {tab === "voids" && (rows as unknown as VoidRow[]).map((r) => <VoidItem key={`${r.kind}-${r.id}`} r={r} />)}
          {tab === "cost_edits" && (rows as unknown as CostEditRow[]).map((r) => <CostEditItem key={r.id} r={r} />)}
          {tab === "counts" &&
            (rows as unknown as CountRow[]).map((r) => (
              <CountItem key={r.id} r={r} canFound={session.shop.started && can(session.staff, "mark_found")} onChanged={() => setVersion((v) => v + 1)} />
            ))}
        </ul>
      )}
    </Screen>
  );
}

function Card({ children, muted }: { children: React.ReactNode; muted?: boolean }) {
  return <li className={`rounded-xl border border-border px-4 py-3 text-sm ${muted ? "opacity-60" : ""}`}>{children}</li>;
}

function ReturnItem({ r }: { r: ReturnRow }) {
  const { t } = useI18n();
  const when = useDateTime();
  return (
    <Card muted={!!r.voided_at}>
      <div className="flex items-center justify-between gap-2">
        <Link href={`/sales/receipt?id=${r.sale_id}`} className="font-semibold underline">
          {t("records.receipt", { no: String(r.receipt_no).padStart(4, "0") })}
        </Link>
        <span className="font-semibold">{formatMoney(r.return_value, t)}</span>
      </div>
      <p className="text-muted">{when(r.created_at)} · {r.staff_name}</p>
      <ul className="mt-1">
        {r.items.map((i, n) => (
          <li key={n}>
            <span dir="auto">{i.label}</span>
            {i.imei && <span className="ms-1 font-mono text-muted" dir="ltr">{i.imei}</span>}
            {i.quantity > 1 && <span className="text-muted"> × {formatNumber(i.quantity)}</span>}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-muted">
        {r.debt_cancelled > 0 && <>{t("records.debtCancelled", { amount: formatMoney(r.debt_cancelled, t) })} · </>}
        {r.refund_amount > 0 &&
          t("records.refunded", {
            amount: formatMoney(r.refund_amount, t),
            method: labelOf({ code: r.refund_method_code, name: r.refund_method_name }, t, "paymentMethods"),
          })}
        {r.trade_in_returned && <> · {t("records.tradeInBack")}</>}
      </p>
      {r.voided_at && <p className="text-danger">{t("void.voidedBecause", { reason: r.void_reason ?? "" })}</p>}
    </Card>
  );
}

function VoidItem({ r }: { r: VoidRow }) {
  const { t } = useI18n();
  const when = useDateTime();
  let title: string;
  if (r.kind === "sale") title = t("records.voidSale", { no: String(r.receipt_no).padStart(4, "0") });
  else if (r.kind === "return") title = t("records.voidReturn", { no: String(r.receipt_no).padStart(4, "0") });
  else if (r.kind === "phone_cost") title = `${t(`extraCost.kinds.${r.cost_kind}`)} · ${r.label ?? ""}`;
  else {
    const extra =
      r.category_code || r.category_name
        ? labelOf({ code: r.category_code ?? null, name: r.category_name ?? null }, t, "expenseCategories")
        : labelOf({ code: r.method_code ?? null, name: r.method_name ?? null }, t, "paymentMethods");
    title = `${t(`money.types.${r.type}`)} · ${extra}`;
  }
  return (
    <Card>
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold" dir="auto">{title}</span>
        <span className="font-semibold">{formatMoney(r.amount, t)}</span>
      </div>
      {r.imei && <p className="font-mono text-muted" dir="ltr">{r.imei}</p>}
      <p className="text-muted">{t("records.recordedBy", { name: r.staff_name, when: when(r.created_at) })}</p>
      <p className="text-muted">{t("records.voidedBy", { name: r.voided_by_name, when: when(r.voided_at) })}</p>
      <p className="text-danger">{t("void.voidedBecause", { reason: r.void_reason })}</p>
    </Card>
  );
}

function CostEditItem({ r }: { r: CostEditRow }) {
  const { t, locale } = useI18n();
  const when = useDateTime();
  return (
    <Card>
      <p className="font-semibold" dir="auto">{r.label}</p>
      {r.imei && <p className="font-mono text-muted" dir="ltr">{r.imei}</p>}
      {r.batch_received_at && (
        <p className="text-muted">
          {t("records.batchOf", { date: new Intl.DateTimeFormat(locale === "ar" ? "ar-u-nu-latn" : locale, { dateStyle: "medium" }).format(new Date(r.batch_received_at)) })}
        </p>
      )}
      <p className="mt-1">
        {r.old_cost == null ? <span className="text-warning">{t("stock.noCost")}</span> : formatMoney(r.old_cost, t)}
        {" ← "}
        <span className="font-semibold">{formatMoney(r.new_cost, t)}</span>
      </p>
      <p className="text-muted">{when(r.edited_at)} · {r.staff_name}</p>
    </Card>
  );
}

function CountItem({ r, canFound, onChanged }: { r: CountRow; canFound: boolean; onChanged: () => void }) {
  const { t } = useI18n();
  const when = useDateTime();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const d = r.details;

  async function markFound(itemId: string) {
    setBusy(itemId);
    setError(null);
    try {
      const { error: rpcError } = await supabase().rpc("mark_phone_found", { p_item_id: itemId });
      if (rpcError) return setError(errorMessage(rpcError, t));
      onChanged();
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">{when(r.created_at)}</span>
        <span className={`font-semibold ${r.loss > 0 ? "text-danger" : ""}`}>{t("records.loss", { amount: formatMoney(r.loss, t) })}</span>
      </div>
      <p className="text-muted">{r.staff_name}{r.note && ` · ${r.note}`}</p>
      <p className="mt-1 text-muted">
        {d.count_phones && t("records.countPhones", { matched: formatNumber(d.phones_matched), expected: formatNumber(d.phones_expected) })}
        {d.count_phones && " · "}
        {t("records.countShort", { count: formatNumber(d.accessories_short) })}
      </p>
      {r.items.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1">
          {r.items.map((i) => (
            <li key={i.id} className="flex items-center justify-between gap-2">
              <span className={i.found_at ? "text-muted line-through" : ""}>
                <span dir="auto">{i.label}</span>
                {i.imei ? <span className="ms-1 font-mono" dir="ltr">{i.imei}</span> : <span> × {formatNumber(i.quantity)}</span>}
                <span className="ms-1 text-muted">{i.cost == null ? t("stock.noCost") : formatMoney(i.cost, t)}</span>
              </span>
              {i.found_at ? (
                <span className="shrink-0 text-xs text-primary">{t("records.foundBy", { name: i.found_by_name ?? "" })}</span>
              ) : (
                i.kind === "phone" &&
                canFound &&
                i.phone_status === "lost" && (
                  <button
                    type="button"
                    disabled={busy === i.id}
                    onClick={() => void markFound(i.id)}
                    className="shrink-0 rounded-lg border border-border px-2 py-1 disabled:opacity-50"
                  >
                    {t("records.found")}
                  </button>
                )
              )}
            </li>
          ))}
        </ul>
      )}
      {(d.extra_imeis.length > 0 || d.accessory_extras.length > 0) && (
        <p className="mt-1 text-muted">
          {t("records.extras")}: {[...d.extra_imeis, ...d.accessory_extras.map((e) => `${e.name} × ${e.quantity}`)].join("، ")}
        </p>
      )}
      {error && <p className="mt-1 text-danger">{error}</p>}
    </Card>
  );
}

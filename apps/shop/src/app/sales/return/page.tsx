"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AppHeader } from "@/components/AppHeader";
import { Card, KV, Pill, SectionTitle, StickyBar, StickyTotal } from "@/components/design";
import { Icon } from "@/components/Icon";
import { MethodPicker } from "@/components/MethodPicker";
import { Alert, Button, Field, Loading, Screen, inputClass } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import { loadPaymentMethods, loadSaleDetails, type PaymentMethod, type SaleDetails } from "@/lib/data";
import { formatDate, formatMoney, todayIso } from "@/lib/format";
import { receiptNumber } from "@/lib/receipt";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/useSession";

// الإرجاع (القسم 2.11): لكل منتج على حدة. المنتج يعود إلى المخزون ← يُلغى دين البيعة أولاً
// ← الباقي يُرَدّ بالطريقة المختارة. بيعة فيها مبادلة تُرجَع كاملة فقط (القسم 11.7).

function ReturnView() {
  const router = useRouter();
  const { t, locale } = useI18n();
  const params = useSearchParams();
  const saleId = params.get("id");
  const { session } = useSession("app");
  const [details, setDetails] = useState<SaleDetails | null>(null);
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [methodId, setMethodId] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [clientId] = useState(() => crypto.randomUUID());

  useEffect(() => {
    if (!session || !saleId) return;
    let cancelled = false;
    (async () => {
      try {
        const [d, m] = await Promise.all([loadSaleDetails(saleId), loadPaymentMethods()]);
        if (cancelled) return;
        setDetails(d);
        setMethods(m);
        setMethodId(m.find((x) => x.kind === "cash" && x.is_enabled)?.id ?? "");
        // بيعة فيها مبادلة: كل المنتجات محددة سلفاً (تُرجَع كاملة)
        if (d.trade_in) setQty(Object.fromEntries(d.items.map((i) => [i.id, i.quantity - i.returned_qty])));
      } catch (err) {
        if (!cancelled) setError(errorMessage(err, t));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session, saleId, t]);

  if (!session || (!details && !error)) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }
  if (!details) {
    return (
      <Screen>
        <AppHeader title={t("return.title")} back="/sales" />
        <Alert>{error}</Alert>
      </Screen>
    );
  }

  const today = todayIso();
  const fullOnly = !!details.trade_in;
  const value = details.items.reduce((s, i) => s + (qty[i.id] ?? 0) * i.unit_price, 0);
  const debtCancel = Math.min(details.debt_remaining, value);
  const tradeBack = fullOnly && details.trade_in?.status === "in_stock";
  const refund = value - debtCancel - (tradeBack ? details.trade_in!.value : 0);
  const method = methods.find((m) => m.id === methodId);

  async function submit() {
    setError(null);
    const items = Object.entries(qty)
      .filter(([, q]) => q > 0)
      .map(([sale_item_id, quantity]) => ({ sale_item_id, quantity }));
    if (items.length === 0) return setError(t("errors.empty_return"));
    if (refund > 0 && !method) return setError(t("errors.invalid_payment_method"));
    setBusy(true);
    try {
      const { error: rpcError } = await supabase().rpc("process_return", {
        p_client_id: clientId,
        p_sale_id: details!.sale.id,
        p_items: items,
        p_refund_method_id: refund > 0 ? methodId : null,
        p_note: note || null,
      });
      if (rpcError) return setError(errorMessage(rpcError, t));
      router.replace(`/sales/receipt?id=${details!.sale.id}`);
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <AppHeader title={t("return.title")} back={`/sales/receipt?id=${details.sale.id}`} />
      <p className="-mt-4 mb-4 text-sm text-muted">
        {t("receipt.number", { no: receiptNumber(details.sale.receipt_no) })} · {formatDate(details.sale.sold_at, locale)}
      </p>
      {fullOnly && <Alert tone="info">{t("return.fullOnly")}</Alert>}

      <div className="mt-3">
        <SectionTitle>{t("return.chooseItems")}</SectionTitle>
      </div>
      <ul className="mt-2 flex flex-col gap-2">
        {details.items.map((i) => {
          const left = i.quantity - i.returned_qty;
          const inWarranty = i.warranty_until ? i.warranty_until >= today : null;
          return (
            <li
              key={i.id}
              onClick={() => {
                // الهاتف: لمسة على البطاقة كلها تختاره أو تلغيه
                if (i.kind === "phone" && left > 0 && !fullOnly) setQty((q) => ({ ...q, [i.id]: (q[i.id] ?? 0) > 0 ? 0 : 1 }));
              }}
              className={`${i.kind === "phone" && left > 0 && !fullOnly ? "cursor-pointer " : ""}rounded-2xl border bg-surface px-4 py-3 ${(qty[i.id] ?? 0) > 0 ? "border-primary ring-2 ring-primary/15" : "border-border"} ${left === 0 ? "opacity-50" : ""}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold" dir="auto">{i.label}</p>
                  {i.imei && <p className="font-mono text-xs text-muted" dir="ltr">{i.imei}</p>}
                  <p className="text-sm text-muted">
                    {formatMoney(i.unit_price, t)}
                    {i.quantity > 1 && ` × ${i.quantity}`}
                    {i.returned_qty > 0 && ` · ${t("return.alreadyReturned", { count: i.returned_qty })}`}
                  </p>
                  {inWarranty != null && (
                    <p className="mt-1">
                      <Pill tone={inWarranty ? "ok" : "danger"}>
                        {inWarranty
                          ? t("return.inWarranty", { date: formatDate(i.warranty_until, locale) })
                          : t("return.warrantyEnded", { date: formatDate(i.warranty_until, locale) })}
                      </Pill>
                    </p>
                  )}
                </div>
                {left > 0 && !fullOnly && (
                  i.kind === "phone" ? (
                    <input
                      type="checkbox"
                      checked={(qty[i.id] ?? 0) > 0}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setQty((q) => ({ ...q, [i.id]: e.target.checked ? 1 : 0 }))}
                      aria-label={t("return.select")}
                      className="size-6 shrink-0"
                    />
                  ) : (
                    <input
                      dir="ltr"
                      inputMode="numeric"
                      value={qty[i.id] ? String(qty[i.id]) : ""}
                      placeholder="0"
                      onChange={(e) => {
                        const n = Math.min(left, Math.max(0, Number(e.target.value.replace(/\D/g, "")) || 0));
                        setQty((q) => ({ ...q, [i.id]: n }));
                      }}
                      aria-label={t("accessories.quantity")}
                      className="min-h-11 w-20 shrink-0 rounded-xl border border-border bg-surface px-3"
                    />
                  )
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {value > 0 && (
        <Card className="mt-5">
          <KV label={t("return.value")} value={formatMoney(value, t)} />
          {debtCancel > 0 && <KV label={t("return.debtCancelled")} value={`− ${formatMoney(debtCancel, t)}`} />}
          {fullOnly && details.trade_in && (
            <p className="py-1.5 text-sm font-semibold">
              {tradeBack
                ? t("return.tradeBack", { imei: details.trade_in.imei, label: details.trade_in.label })
                : t("return.tradeSold", { amount: formatMoney(details.trade_in.value, t) })}
            </p>
          )}
          <KV label={t("return.refund")} value={formatMoney(Math.max(refund, 0), t)} strong />
        </Card>
      )}

      {refund > 0 && (
        <div className="mt-4">
          <Field label={t("return.refundFrom")}>
            <MethodPicker
              methods={methods}
              value={methodId}
              onChange={setMethodId}
              credit={details.customer ? details.customer.credit : null}
            />
          </Field>
        </div>
      )}
      <div className="mt-4">
        <Field label={`${t("common.note")} (${t("common.optional")})`}>
          <input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
        </Field>
      </div>

      {error && (
        <div className="mt-4">
          <Alert>{error}</Alert>
        </div>
      )}
      <StickyBar>
        <StickyTotal label={t("return.refund")} value={formatMoney(Math.max(refund, 0), t)} />
        <Button onClick={() => void submit()} disabled={busy || value === 0} className="flex items-center gap-2 px-5">
          <Icon name="check" className="size-5" />
          {busy ? t("common.saving") : t("return.confirm")}
        </Button>
      </StickyBar>
    </Screen>
  );
}

export default function ReturnPage() {
  return (
    <Suspense fallback={null}>
      <ReturnView />
    </Suspense>
  );
}

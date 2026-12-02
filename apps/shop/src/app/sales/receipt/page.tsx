"use client";

import Link from "next/link";
import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AppHeader } from "@/components/AppHeader";
import { Card, Pill, SectionTitle } from "@/components/design";
import { Icon } from "@/components/Icon";
import { CustomerPicker, type CustomerChoice } from "@/components/CustomerPicker";
import { Receipt } from "@/components/Receipt";
import { Sheet } from "@/components/Sheet";
import { Alert, Button, Loading, Screen } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import { buildReceiptPdf, canShareFile, downloadFile, receiptNumber, shareFile, type ReceiptData } from "@/lib/receipt";
import { can } from "@phone-shops/core";
import { VoidSheet } from "@/components/VoidSheet";
import { loadSaleDetails, type SaleDetails } from "@/lib/data";
import { formatDate, formatMoney } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/useSession";

// الوصل بعد البيع، أو من «آخر المبيعات» (القسم 2.8 و11.6).
// الـ PDF يُجهَّز مسبقاً عند فتح الصفحة، فيعمل زر «مشاركة» فوراً على الآيفون.

function ReceiptView() {
  const { t } = useI18n();
  const params = useSearchParams();
  const saleId = params.get("id");
  const { session } = useSession("app");
  const receiptRef = useRef<HTMLDivElement>(null);

  const [data, setData] = useState<ReceiptData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [version, setVersion] = useState(0);
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [details, setDetails] = useState<SaleDetails | null>(null);
  const [voiding, setVoiding] = useState<{ kind: "sale" } | { kind: "return"; id: string } | null>(null);
  const { locale } = useI18n();

  useEffect(() => {
    if (!session || !saleId) return;
    let cancelled = false;
    (async () => {
      const { data: rc, error: rpcError } = await supabase().rpc("get_receipt", { p_sale_id: saleId });
      if (cancelled) return;
      if (rpcError) return setError(errorMessage(rpcError, t));
      setData(rc as ReceiptData);
      setFile(null);
      try {
        const d = await loadSaleDetails(saleId);
        if (!cancelled) setDetails(d);
      } catch {
        // الإرجاع والإلغاء يختفيان فقط
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session, saleId, version, t]);

  // تجهيز الـ PDF بعد رسم الوصل
  useEffect(() => {
    if (!data || !receiptRef.current) return;
    let cancelled = false;
    const node = receiptRef.current;
    const timer = window.setTimeout(async () => {
      try {
        const pdf = await buildReceiptPdf(node, `receipt-${receiptNumber(data.sale.receipt_no)}.pdf`);
        if (!cancelled) setFile(pdf);
      } catch {
        if (!cancelled) setError(t("errors.receipt_failed"));
      }
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [data, t]);

  if (!session || (!data && !error)) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  const title = data ? t("receipt.number", { no: receiptNumber(data.sale.receipt_no) }) : t("receipt.title");

  return (
    <Screen>
      <AppHeader title={title} back="/sales" />
      {error && <Alert>{error}</Alert>}
      {data && (
        <>
          {data.sale.status !== "completed" && (
            <div className="mb-3">
              <Pill tone={data.sale.status === "voided" ? "danger" : "warn"}>{t(`receipt.status.${data.sale.status}`)}</Pill>
            </div>
          )}
          <div className="mx-auto overflow-hidden rounded-2xl border border-border shadow-sm">
            <Receipt ref={receiptRef} data={data} />
          </div>

          <div className="mt-5 flex flex-col gap-2.5">
            {file && canShareFile(file) && (
              <Button
                onClick={() => {
                  shareFile(file, title).catch(() => downloadFile(file));
                }}
                className="flex items-center justify-center gap-2"
              >
                <Icon name="upload" className="size-5" />
                {t("receipt.share")}
              </Button>
            )}
            <div className="grid grid-cols-2 gap-2.5">
              <Button
                variant={file && canShareFile(file) ? "secondary" : "primary"}
                disabled={!file}
                onClick={() => file && downloadFile(file)}
                className="col-span-1 flex items-center justify-center gap-2 text-sm"
              >
                <Icon name="receipt" className="size-5" />
                {file ? t("receipt.savePdf") : t("receipt.preparing")}
              </Button>
              <Link href="/sales/new" className="flex min-h-12 items-center justify-center gap-2 rounded-2xl border border-border bg-surface text-sm">
                <Icon name="sale" className="size-5 text-accent" />
                {t("sale.newSale")}
              </Link>
            </div>
            {!data.customer && data.sale.status !== "voided" && (
              <Button variant="secondary" onClick={() => setSavingCustomer(true)} className="flex items-center justify-center gap-2 text-sm">
                <Icon name="users" className="size-5 text-accent" />
                {t("receipt.saveCustomer")}
              </Button>
            )}
          </div>

          {details && (
            <SaleActions
              details={details}
              session={session}
              locale={locale}
              onVoidSale={() => setVoiding({ kind: "sale" })}
              onVoidReturn={(id) => setVoiding({ kind: "return", id })}
            />
          )}
        </>
      )}

      {voiding && details && (
        <VoidSheet
          title={voiding.kind === "sale" ? t("void.saleTitle") : t("void.returnTitle")}
          description={voiding.kind === "sale" ? t("void.saleHint") : t("void.returnHint")}
          rpc={voiding.kind === "sale" ? "void_sale" : "void_return"}
          args={voiding.kind === "sale" ? { p_sale_id: details.sale.id } : { p_return_id: voiding.id }}
          onClose={() => setVoiding(null)}
          onDone={() => {
            setVoiding(null);
            setVersion((v) => v + 1);
          }}
        />
      )}

      {savingCustomer && data && (
        <SaveCustomerSheet
          saleId={data.sale.id}
          onClose={() => setSavingCustomer(false)}
          onSaved={() => {
            setSavingCustomer(false);
            setVersion((v) => v + 1);
          }}
        />
      )}
    </Screen>
  );
}

// الإرجاع والإلغاء والمرتجعات السابقة (القسم 2.11 و2.12).
function SaleActions({
  details,
  session,
  locale,
  onVoidSale,
  onVoidReturn,
}: {
  details: SaleDetails;
  session: NonNullable<ReturnType<typeof useSession>["session"]>;
  locale: "ar" | "en" | "fr";
  onVoidSale: () => void;
  onVoidReturn: (id: string) => void;
}) {
  const { t } = useI18n();
  const staff = session.staff;
  const sale = details.sale;
  const voided = sale.status === "voided";
  const returnable = !voided && details.items.some((i) => i.returned_qty < i.quantity);
  const canReturn = returnable && can(staff, "process_return");
  const canVoidSale = !voided && can(staff, "void", { createdBy: sale.staff_id, createdAt: sale.sold_at });

  return (
    <section className="mt-6 flex flex-col gap-3">
      {voided && <Alert>{t("void.voidedBecause", { reason: sale.void_reason ?? "" })}</Alert>}
      {canReturn && (
        <Link href={`/sales/return?id=${sale.id}`} className="flex min-h-12 items-center justify-center gap-2 rounded-2xl border border-border bg-surface font-semibold">
          <Icon name="used" className="size-5 text-accent" />
          {t("return.title")}
        </Link>
      )}
      {details.returns.length > 0 && (
        <div className="flex flex-col gap-2">
          <SectionTitle>{t("return.history")}</SectionTitle>
          {details.returns.map((r) => {
            const canVoid = !r.voided_at && can(staff, "void", { createdBy: r.staff_id, createdAt: r.created_at });
            return (
              <Card key={r.id} className={`text-sm ${r.voided_at ? "opacity-60" : ""}`}>
                <p className="flex items-center justify-between gap-2 font-semibold">
                  <span>
                    {formatDate(r.created_at, locale)} · {r.staff_name}
                  </span>
                  {r.voided_at && <Pill tone="danger">{t("receipt.status.voided")}</Pill>}
                </p>
                <p className="text-muted">
                  {t("return.value")}: {formatMoney(r.return_value, t)}
                  {r.debt_cancelled > 0 && ` · ${t("return.debtCancelled")}: ${formatMoney(r.debt_cancelled, t)}`}
                  {r.refund_amount > 0 && ` · ${t("return.refund")}: ${formatMoney(r.refund_amount, t)}`}
                  {r.trade_in_returned && ` · ${t("return.tradeBackShort")}`}
                </p>
                {r.voided_at && <p className="text-danger">{t("void.voidedBecause", { reason: r.void_reason ?? "" })}</p>}
                {canVoid && (
                  <button type="button" onClick={() => onVoidReturn(r.id)} className="mt-1 text-danger underline">
                    {t("void.action")}
                  </button>
                )}
              </Card>
            );
          })}
        </div>
      )}
      {canVoidSale && (
        <Button variant="ghost" onClick={onVoidSale} className="text-danger!">
          {t("void.saleTitle")}
        </Button>
      )}
    </section>
  );
}

function SaveCustomerSheet({ saleId, onClose, onSaved }: { saleId: string; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [customer, setCustomer] = useState<CustomerChoice>({ kind: "new", name: "", phone: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setError(null);
    if (customer.kind === "new" && !customer.name.trim() && !customer.phone.trim()) return setError(t("errors.customer_name_or_phone_required"));
    setBusy(true);
    try {
      const { error: rpcError } = await supabase().rpc("attach_customer", {
        p_sale_id: saleId,
        p_customer_id: customer.kind === "existing" ? customer.customer.id : null,
        p_name: customer.kind === "new" ? customer.name : null,
        p_phone: customer.kind === "new" ? customer.phone : null,
      });
      if (rpcError) return setError(errorMessage(rpcError, t));
      onSaved();
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={t("receipt.saveCustomer")} onClose={onClose}>
      <p className="mb-3 text-sm text-muted">{t("receipt.saveCustomerHint")}</p>
      <CustomerPicker value={customer} onChange={setCustomer} nameRequired={false} />
      {error && (
        <div className="mt-3">
          <Alert>{error}</Alert>
        </div>
      )}
      <Button onClick={() => void save()} disabled={busy} className="mt-4 w-full">
        {busy ? t("common.saving") : t("common.save")}
      </Button>
    </Sheet>
  );
}

export default function ReceiptPage() {
  return (
    <Suspense fallback={null}>
      <ReceiptView />
    </Suspense>
  );
}

"use client";

import Link from "next/link";
import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AppHeader } from "@/components/AppHeader";
import { CustomerPicker, type CustomerChoice } from "@/components/CustomerPicker";
import { Receipt } from "@/components/Receipt";
import { Sheet } from "@/components/Sheet";
import { Alert, Button, Loading, Screen } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import { buildReceiptPdf, canShareFile, downloadFile, receiptNumber, shareFile, type ReceiptData } from "@/lib/receipt";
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

  useEffect(() => {
    if (!session || !saleId) return;
    let cancelled = false;
    (async () => {
      const { data: rc, error: rpcError } = await supabase().rpc("get_receipt", { p_sale_id: saleId });
      if (cancelled) return;
      if (rpcError) return setError(errorMessage(rpcError, t));
      setData(rc as ReceiptData);
      setFile(null);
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
          <div className="mx-auto overflow-hidden rounded-xl border border-border shadow-sm">
            <Receipt ref={receiptRef} data={data} />
          </div>

          <div className="mt-6 flex flex-col gap-3">
            {file && canShareFile(file) && (
              <Button
                onClick={() => {
                  shareFile(file, title).catch(() => downloadFile(file));
                }}
              >
                {t("receipt.share")}
              </Button>
            )}
            <Button variant={file && canShareFile(file) ? "secondary" : "primary"} disabled={!file} onClick={() => file && downloadFile(file)}>
              {file ? t("receipt.savePdf") : t("receipt.preparing")}
            </Button>
            {!data.customer && data.sale.status !== "voided" && (
              <Button variant="secondary" onClick={() => setSavingCustomer(true)}>
                {t("receipt.saveCustomer")}
              </Button>
            )}
            <Link href="/sales/new" className="flex min-h-12 items-center justify-center rounded-xl border border-border">
              {t("sale.newSale")}
            </Link>
          </div>
        </>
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

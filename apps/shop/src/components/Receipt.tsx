"use client";

import { forwardRef } from "react";
import { DIRECTION } from "@/i18n/config";
import { labelOf } from "@/i18n/labels";
import { translator } from "@/i18n/translate";
import { formatNumber } from "@/lib/format";
import { receiptNumber, type ReceiptData } from "@/lib/receipt";

// الوصل (القسم 2.8): اسم المحل وهاتفه ومدينته (11.6)، ورقم الوصل المتسلسل، والتاريخ،
// والمنتجات والأسعار، وطرق الدفع، والمتبقي ديناً، والضمان إن وُجد.
// بلغة البائع الذي أصدره (القسم 1). أبيض دائماً (حتى في الوضع الداكن) لأنه يصير PDF.

const INTL: Record<string, string> = { ar: "ar-u-nu-latn", en: "en-GB", fr: "fr-FR" };

export const Receipt = forwardRef<HTMLDivElement, { data: ReceiptData }>(function Receipt({ data }, ref) {
  const locale = data.staff.locale;
  const t = translator(locale);
  const money = (n: number) => t("common.currency", { amount: formatNumber(n) });
  const date = (v: string, withTime = false) =>
    new Intl.DateTimeFormat(INTL[locale], withTime ? { dateStyle: "medium", timeStyle: "short" } : { dateStyle: "medium" }).format(new Date(v));

  return (
    <div
      ref={ref}
      dir={DIRECTION[locale]}
      lang={locale}
      style={{ width: 340, background: "#ffffff", color: "#111111", fontFamily: "var(--font-app), system-ui, sans-serif" }}
      className="px-5 py-6 text-[13px] leading-relaxed"
    >
      <div className="text-center">
        <p className="text-lg font-bold">{data.shop.name}</p>
        {(data.shop.phone || data.shop.city) && (
          <p className="text-[12px]" style={{ color: "#444" }}>
            {data.shop.phone && <span dir="ltr">{data.shop.phone}</span>}
            {data.shop.phone && data.shop.city && " · "}
            {data.shop.city}
          </p>
        )}
      </div>

      <div className="my-3 border-t border-dashed" style={{ borderColor: "#999" }} />

      <div className="flex justify-between gap-2">
        <span className="font-semibold">{t("receipt.number", { no: receiptNumber(data.sale.receipt_no) })}</span>
        <span>{date(data.sale.sold_at, true)}</span>
      </div>
      <p>{t("receipt.seller", { name: data.staff.display_name })}</p>
      {data.customer && (data.customer.name || data.customer.phone) && (
        <p>
          {t("receipt.customer")}: {data.customer.name}
          {data.customer.name && data.customer.phone && " · "}
          {data.customer.phone && <span dir="ltr">{data.customer.phone}</span>}
        </p>
      )}
      {data.sale.status !== "completed" && <p className="font-bold">{t(`receipt.status.${data.sale.status}`)}</p>}

      <div className="my-3 border-t border-dashed" style={{ borderColor: "#999" }} />

      <ul className="flex flex-col gap-2">
        {data.items.map((item, i) => (
          <li key={i}>
            <div className="flex justify-between gap-2">
              <span className="font-semibold" dir="auto">{item.label}</span>
              <span className="shrink-0">{money(item.line_total)}</span>
            </div>
            {item.imei && (
              <p className="text-[11px]" style={{ color: "#444" }} dir="ltr">
                IMEI {item.imei}
              </p>
            )}
            {item.quantity > 1 && (
              <p className="text-[11px]" style={{ color: "#444" }}>
                {formatNumber(item.quantity)} × {money(item.unit_price)}
              </p>
            )}
            {item.warranty_until && (
              <p className="text-[11px]" style={{ color: "#444" }}>
                {t("receipt.warrantyUntil", { date: date(item.warranty_until) })}
              </p>
            )}
          </li>
        ))}
      </ul>

      <div className="my-3 border-t border-dashed" style={{ borderColor: "#999" }} />

      <div className="flex justify-between text-base font-bold">
        <span>{t("receipt.total")}</span>
        <span>{money(data.sale.total)}</span>
      </div>
      <ul className="mt-2 flex flex-col gap-0.5">
        {data.payments.map((p, i) => (
          <li key={i} className="flex justify-between gap-2">
            <span>
              {labelOf(p, t, "paymentMethods")}
              {p.reference_no && (
                <span className="text-[11px]" style={{ color: "#444" }} dir="ltr">
                  {" "}#{p.reference_no}
                </span>
              )}
            </span>
            <span>{money(p.amount)}</span>
          </li>
        ))}
      </ul>
      {data.debt_remaining > 0 && (
        <div className="mt-2 flex justify-between font-bold">
          <span>{t("receipt.debtRemaining")}</span>
          <span>{money(data.debt_remaining)}</span>
        </div>
      )}
    </div>
  );
});

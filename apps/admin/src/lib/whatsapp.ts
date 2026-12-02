import { t } from "@/i18n/t";
import { formatDate, formatNumber } from "./format";

/** هاتف موريتاني من 8 أرقام ← 222 للاتصال وواتساب (القسم 11.3). */
export function intlPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length === 8 ? `222${digits}` : digits;
}

/** رسالة «ينتهي هذا الأسبوع» الجاهزة (11.13). */
export function expiryWhatsAppUrl(shop: { owner_name: string; owner_phone: string; name: string; ends_at: string; monthly_price: number }) {
  const text = t("whatsapp.expiry", {
    owner: shop.owner_name,
    shop: shop.name,
    date: formatDate(shop.ends_at),
    price: formatNumber(shop.monthly_price),
  });
  return `https://wa.me/${intlPhone(shop.owner_phone)}?text=${encodeURIComponent(text)}`;
}

export function whatsAppUrl(phone: string) {
  return `https://wa.me/${intlPhone(phone)}`;
}

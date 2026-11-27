"use client";

import { useI18n } from "@/i18n/I18nProvider";
import type { SessionInfo } from "@/lib/session";

// «اشتراكك ينتهي بعد X أيام» مع رقم Mauri-Alpha (القسم 2.16). للمالك فقط، قبل 7 أيام من النهاية (القسم 11.5).
const WARN_DAYS = 7;
const DAY_MS = 86_400_000;

export function SubscriptionNotice({ session }: { session: SessionInfo }) {
  const { t } = useI18n();
  if (session.staff.role !== "owner") return null;

  const ends = Math.max(
    new Date(session.shop.trial_ends_at).getTime(),
    session.shop.paid_until ? new Date(session.shop.paid_until).getTime() : 0,
  );
  // eslint-disable-next-line react-hooks/purity -- التاريخ الحالي مقصود هنا (عدّ الأيام المتبقية)
  const days = Math.ceil((ends - Date.now()) / DAY_MS);
  if (days > WARN_DAYS || days <= 0) return null;

  const phone = session.support_phone;
  const intl = phone && /^\d{8}$/.test(phone) ? `222${phone}` : phone;

  return (
    <div role="status" className="rounded-xl bg-warning-bg px-4 py-3 text-sm text-warning">
      <p className="font-semibold">{t("subscription.endsIn", { days })}</p>
      {phone && (
        <p className="mt-1">
          {t("subscription.contact")}{" "}
          <a href={`https://wa.me/${intl}`} target="_blank" rel="noopener noreferrer" className="font-semibold underline" dir="ltr">
            {phone}
          </a>
        </p>
      )}
    </div>
  );
}

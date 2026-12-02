"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { AppHeader } from "@/components/AppHeader";
import { Alert, Button, Loading, Screen } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import { formatDate, formatMoney } from "@/lib/format";
import { useOnline } from "@/lib/network";
import { readSyncedSales, removeOutboxOp, syncOutbox, useOutbox, type OutboxOp, type SyncedSale } from "@/lib/offline";
import { useSession } from "@/lib/useSession";

// عمليات لم تُرسل بعد (القسم 2.18، 11.14): المنتظرة تُرسل وحدها عند عودة الإنترنت.
// المرفوضة تبقى بسبب رفضها، ومن سجّلها يحذفها بنفسه بعد قراءة السبب. لا تختفي وحدها أبداً.

function timeOf(iso: string, locale: Parameters<typeof formatDate>[1]) {
  const d = new Date(iso);
  return `${formatDate(iso, locale)} ${d.toLocaleTimeString(locale === "ar" ? "ar-u-nu-latn" : locale, { hour: "2-digit", minute: "2-digit" })}`;
}

export default function OutboxPage() {
  const { t, locale } = useI18n();
  const { session } = useSession("app");
  const online = useOnline();
  const ops = useOutbox();
  const [confirm, setConfirm] = useState<OutboxOp | null>(null);
  const [busy, setBusy] = useState(false);

  // تُقرأ من جديد كلما تغيّرت القائمة (بعد كل إرسال)
  const synced = useMemo<SyncedSale[]>(() => (ops ? readSyncedSales() : []), [ops]);

  if (!session) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  const pending = ops.filter((o) => o.status === "pending");
  const failed = ops.filter((o) => o.status === "failed");

  return (
    <Screen>
      <AppHeader title={t("offline.outboxTitle")} />
      <p className="-mt-3 mb-4 text-sm text-muted">{t("offline.outboxHint")}</p>

      {failed.length > 0 && (
        <section className="mb-6">
          <h2 className="mb-2 font-semibold text-danger">{t("offline.failedTitle")}</h2>
          <ul className="flex flex-col gap-2">
            {failed.map((op) => (
              <li key={op.id} className="rounded-xl border border-danger px-4 py-3 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-semibold">{t(`offline.kinds.${op.kind}`)}</span>
                  <span className="font-semibold">{formatMoney(op.summary.amount, t)}</span>
                </div>
                <p className="text-muted">{timeOf(op.occurred_at, locale)}</p>
                <p className="mt-1 text-danger">{errorMessage({ message: op.error }, t)}</p>
                {confirm?.id === op.id ? (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <Button
                      variant="secondary"
                      className="border-danger font-semibold text-danger"
                      onClick={() => {
                        setConfirm(null);
                        void removeOutboxOp(op.id);
                      }}
                    >
                      {t("offline.deleteConfirm")}
                    </Button>
                    <Button variant="secondary" onClick={() => setConfirm(null)}>
                      {t("common.cancel")}
                    </Button>
                  </div>
                ) : (
                  <button type="button" onClick={() => setConfirm(op)} className="mt-2 rounded-lg border border-border px-3 py-1.5">
                    {t("offline.delete")}
                  </button>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">{t("offline.failedHint")}</p>
        </section>
      )}

      <section className="mb-6">
        <h2 className="mb-2 font-semibold">{t("offline.pendingTitle")}</h2>
        {pending.length === 0 ? (
          <p className="text-sm text-muted">{t("offline.nonePending")}</p>
        ) : (
          <>
            <ul className="flex flex-col gap-2">
              {pending.map((op) => (
                <li key={op.id} className="flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 text-sm">
                  <span>
                    <span className="block font-semibold">{t(`offline.kinds.${op.kind}`)}</span>
                    <span className="block text-muted">{timeOf(op.occurred_at, locale)}</span>
                  </span>
                  <span className="font-semibold">{formatMoney(op.summary.amount, t)}</span>
                </li>
              ))}
            </ul>
            {online ? (
              <Button
                variant="secondary"
                className="mt-3 w-full"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  await syncOutbox();
                  setBusy(false);
                }}
              >
                {busy ? t("offline.sending") : t("offline.sendNow")}
              </Button>
            ) : (
              <Alert tone="info">{t("offline.waiting")}</Alert>
            )}
          </>
        )}
      </section>

      {synced.length > 0 && (
        <section>
          <h2 className="mb-2 font-semibold">{t("offline.syncedTitle")}</h2>
          <ul className="flex flex-col gap-2">
            {synced.map((s) => (
              <li key={s.sale_id}>
                <Link href={`/sales/receipt?id=${s.sale_id}`} className="flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 text-sm">
                  <span>
                    <span className="block font-semibold">{t("offline.kinds.sale")}</span>
                    <span className="block text-muted">{timeOf(s.occurred_at, locale)}</span>
                  </span>
                  <span className="text-primary">{t("offline.openReceipt")}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Screen>
  );
}

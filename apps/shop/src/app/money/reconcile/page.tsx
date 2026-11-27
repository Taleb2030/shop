"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { useBalances } from "@/components/MoneyBits";
import { Alert, Button, Field, Loading, Screen, inputClass } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage, labelOf } from "@/i18n/labels";
import { formatMoney } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/useSession";

// المطابقة (القسم 2.13): المالك يكتب الرصيد الفعلي لكل طريقة. يظهر الفرق، ويُصحَّح الرصيد إلى الفعلي،
// ويُسجَّل الفرق كعجز أو زيادة مع التاريخ والاسم. الخانة الفارغة = لا مطابقة لهذه الطريقة الآن.

/** عدد صحيح (قد يكون سالباً)، أو null إن كانت الخانة فارغة. */
function parseSigned(v: string): number | null | undefined {
  const s = v.trim().replace(/[,\s]/g, "");
  if (s === "") return null;
  return /^-?\d+$/.test(s) ? Number(s) : undefined;
}

export default function ReconcilePage() {
  const router = useRouter();
  const { t } = useI18n();
  const { session } = useSession("app");
  const [version, setVersion] = useState(0);
  const balances = useBalances(session, version);
  const [actual, setActual] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [clientId, setClientId] = useState(() => crypto.randomUUID());

  useEffect(() => {
    if (session && (!session.shop.started || !can(session.staff, "reconcile"))) router.replace("/");
  }, [session, router]);

  if (!session || !balances) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  const list = Object.values(balances).filter((b) => b.is_enabled || b.expected !== 0);
  const entered = list
    .map((b) => ({ b, value: parseSigned(actual[b.payment_method_id] ?? "") }))
    .filter((x) => x.value !== null);
  const invalid = entered.some((x) => x.value === undefined);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const { error: rpcError } = await supabase().rpc("reconcile", {
        p_client_id: clientId,
        p_items: entered.map((x) => ({ method_id: x.b.payment_method_id, actual: x.value })),
        p_note: note || null,
      });
      if (rpcError) {
        setConfirming(false);
        return setError(errorMessage(rpcError, t));
      }
      setDone(t("money.reconciled"));
      setActual({});
      setNote("");
      setConfirming(false);
      setClientId(crypto.randomUUID());
      setVersion((v) => v + 1);
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <AppHeader title={t("money.actions.reconcile")} back="/money" />
      <p className="-mt-3 mb-4 text-sm text-muted">{t("money.reconcileHint")}</p>
      {done && (
        <div className="mb-4">
          <Alert tone="info">{done}</Alert>
        </div>
      )}
      <ul className="flex flex-col gap-3">
        {list.map((b) => {
          const v = parseSigned(actual[b.payment_method_id] ?? "");
          const diff = typeof v === "number" ? v - b.expected : null;
          return (
            <li key={b.payment_method_id} className="rounded-xl border border-border p-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold">{labelOf(b, t, "paymentMethods")}</span>
                <span className="text-sm text-muted">
                  {t("money.expected")}: {formatMoney(b.expected, t)}
                </span>
              </div>
              <input
                dir="ltr"
                inputMode="numeric"
                placeholder={t("money.actual")}
                value={actual[b.payment_method_id] ?? ""}
                onChange={(e) => {
                  setConfirming(false);
                  setActual((a) => ({ ...a, [b.payment_method_id]: e.target.value }));
                }}
                className={`${inputClass} mt-2`}
              />
              {diff != null && diff !== 0 && (
                <p className={`mt-1 text-sm font-semibold ${diff < 0 ? "text-danger" : "text-primary"}`}>
                  {diff < 0 ? t("money.shortage", { amount: formatMoney(-diff, t) }) : t("money.surplus", { amount: formatMoney(diff, t) })}
                </p>
              )}
              {diff === 0 && <p className="mt-1 text-sm text-primary">{t("money.matches")}</p>}
            </li>
          );
        })}
      </ul>
      <div className="mt-4">
        <Field label={`${t("common.note")} (${t("common.optional")})`}>
          <input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
        </Field>
      </div>
      {error && (
        <div className="mt-3">
          <Alert>{error}</Alert>
        </div>
      )}
      {confirming ? (
        <div className="mt-4 flex flex-col gap-2 rounded-xl border border-warning bg-warning-bg p-4">
          <p className="text-sm text-warning">{t("money.reconcileConfirm")}</p>
          <Button onClick={() => void submit()} disabled={busy}>
            {busy ? t("common.saving") : t("money.reconcileYes")}
          </Button>
          <Button variant="secondary" onClick={() => setConfirming(false)}>
            {t("common.cancel")}
          </Button>
        </div>
      ) : (
        <Button
          onClick={() => {
            if (invalid) return setError(t("errors.invalid_amount"));
            if (entered.length === 0) return setError(t("money.enterActual"));
            setError(null);
            setConfirming(true);
          }}
          className="mt-4 w-full"
        >
          {t("money.actions.reconcile")}
        </Button>
      )}
    </Screen>
  );
}

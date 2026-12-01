"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { BalanceWarning, MoneyMethodSelect, defaultCash, useBalances } from "@/components/MoneyBits";
import { Alert, Button, Field, Loading, Screen, inputClass } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import { loadPaymentMethods, type PaymentMethod } from "@/lib/data";
import { formatMoney, parseAmount } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/useSession";

// حركات المالك (القسم 2.13): تحويل بين الطرق، وسحب المالك، وإيداع المالك (ومنه مال الدعم الخارجي، 11.5).
// لا تؤثر على الأرباح. المالك فقط.

type Kind = "transfer" | "withdrawal" | "deposit";

export default function OwnerMovesPage() {
  const router = useRouter();
  const { t } = useI18n();
  const { session } = useSession("app");
  const [methods, setMethods] = useState<PaymentMethod[] | null>(null);
  const [kind, setKind] = useState<Kind>("transfer");
  const [amount, setAmount] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [clientId, setClientId] = useState(() => crypto.randomUUID());
  const [version, setVersion] = useState(0);
  const balances = useBalances(session, version);

  useEffect(() => {
    if (!session) return;
    if (!session.shop.started || !can(session.staff, "owner_money_move")) {
      router.replace("/");
      return;
    }
    let cancelled = false;
    loadPaymentMethods()
      .then((m) => {
        if (cancelled) return;
        setMethods(m);
        setFrom(defaultCash(m));
        setTo(m.find((x) => x.kind === "app" && x.is_enabled)?.id ?? defaultCash(m));
      })
      .catch((err) => !cancelled && setError(errorMessage(err, t)));
    return () => {
      cancelled = true;
    };
  }, [session, router, t]);

  if (!session || !methods) {
    return (
      <Screen>
        {error ? <Alert>{error}</Alert> : <Loading label={t("common.loading")} />}
      </Screen>
    );
  }

  const value = parseAmount(amount);
  // طريقة مخفية بقي فيها رصيد: يحوّله المالك منها أو يسحبه حتى يصير صفراً (11.12).
  const hiddenWithBalance = methods.filter(
    (m) => !m.is_enabled && (m.kind === "cash" || m.kind === "app") && (balances?.[m.id]?.expected ?? 0) !== 0,
  );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setDone(null);
    if (!value) return setError(t("errors.invalid_amount"));
    if (kind === "transfer" && from === to) return setError(t("errors.same_method"));
    setBusy(true);
    try {
      const { error: rpcError } = await supabase().rpc("owner_money_move", {
        p_client_id: clientId,
        p_kind: kind,
        p_amount: value,
        p_from_method: kind === "deposit" ? null : from,
        p_to_method: kind === "withdrawal" ? null : to,
        p_note: note || null,
      });
      if (rpcError) return setError(errorMessage(rpcError, t));
      setDone(t(`money.ownerSaved.${kind}`, { amount: formatMoney(value, t) }));
      setClientId(crypto.randomUUID());
      setAmount("");
      setNote("");
      setVersion((v) => v + 1);
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <AppHeader title={t("money.actions.owner")} back="/money" />
      <p className="-mt-3 mb-4 text-sm text-muted">{t("money.ownerHint")}</p>
      {done && (
        <div className="mb-4">
          <Alert tone="info">{done}</Alert>
        </div>
      )}
      <div role="tablist" className="mb-4 grid grid-cols-3 gap-1 rounded-xl border border-border p-1">
        {(["transfer", "withdrawal", "deposit"] as const).map((k) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={kind === k}
            onClick={() => setKind(k)}
            className="min-h-10 rounded-lg text-sm aria-selected:bg-foreground aria-selected:text-background"
          >
            {t(`money.ownerKinds.${k}`)}
          </button>
        ))}
      </div>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label={t("debts.amount")}>
          <input required dir="ltr" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputClass} />
        </Field>
        {kind !== "deposit" && (
          <Field label={t("money.from")}>
            <MoneyMethodSelect
              methods={methods}
              value={from}
              onChange={setFrom}
              label={t("money.from")}
              extra={hiddenWithBalance}
            />
          </Field>
        )}
        {kind !== "withdrawal" && (
          <Field label={t("money.to")}>
            <MoneyMethodSelect methods={methods} value={to} onChange={setTo} label={t("money.to")} />
          </Field>
        )}
        {kind !== "deposit" && <BalanceWarning balances={balances} methodId={from} amount={value} />}
        <Field label={`${t("common.note")} (${t("common.optional")})`} hint={kind === "deposit" ? t("money.depositHint") : undefined}>
          <input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
        </Field>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" disabled={busy}>
          {busy ? t("common.saving") : t("common.save")}
        </Button>
      </form>
    </Screen>
  );
}

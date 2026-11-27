"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { CustomerPicker, type CustomerChoice } from "@/components/CustomerPicker";
import { EMPTY_OLD_PHONE, OldPhoneForm, oldPhoneError, type OldPhone } from "@/components/OldPhoneForm";
import { Alert, Button, Field, Loading, Screen, inputClass } from "@/components/ui";
import { EMPTY_EXTRA_COST, ExtraCostFields, extraCostError, saveExtraCost, type ExtraCost } from "@/components/ExtraCostFields";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage, labelOf } from "@/i18n/labels";
import { loadModels, loadPaymentMethods, type Model, type PaymentMethod } from "@/lib/data";
import { formatMoney, parseAmount } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/useSession";

// شراء هاتف مستعمل من زبون (القسم 2.9 و11.6): يدخل المخزون بتكلفة ما دُفع فيه،
// والمال يخرج من الطريقة المختارة. لا ربح ولا خسارة عند الشراء. للمالك وللبائع الذي عنده can_buy_used.

export default function BuyUsedPhonePage() {
  const router = useRouter();
  const { t } = useI18n();
  const { session } = useSession("app");
  const [models, setModels] = useState<Model[] | null>(null);
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [phone, setPhone] = useState<OldPhone>(EMPTY_OLD_PHONE);
  const [price, setPrice] = useState("");
  const [methodId, setMethodId] = useState("");
  const [reference, setReference] = useState("");
  const [customerOn, setCustomerOn] = useState(false);
  const [customer, setCustomer] = useState<CustomerChoice>({ kind: "new", name: "", phone: "" });
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const [clientId, setClientId] = useState(() => crypto.randomUUID());
  const [allMethods, setAllMethods] = useState<PaymentMethod[]>([]);
  const [extra, setExtra] = useState<ExtraCost>(EMPTY_EXTRA_COST);

  useEffect(() => {
    if (!session) return;
    if (!session.shop.started || !can(session.staff, "buy_used")) {
      router.replace("/");
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const [m, pm] = await Promise.all([loadModels(), loadPaymentMethods()]);
        if (cancelled) return;
        const money = pm.filter((x) => x.is_enabled && (x.kind === "cash" || x.kind === "app"));
        setModels(m);
        setMethods(money);
        setAllMethods(pm);
        setMethodId(money[0]?.id ?? "");
      } catch (err) {
        if (!cancelled) setError(errorMessage(err, t));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session, router, t]);

  if (!session || !models) {
    return (
      <Screen>
        {error ? <Alert>{error}</Alert> : <Loading label={t("common.loading")} />}
      </Screen>
    );
  }

  const method = methods.find((m) => m.id === methodId);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const value = parseAmount(price);
    const problem = oldPhoneError(phone, t);
    if (problem) return setError(problem);
    if (!value) return setError(t("errors.invalid_amount"));
    if (!method) return setError(t("errors.invalid_payment_method"));
    const extraProblem = extraCostError(extra, true, t);
    if (extraProblem) return setError(extraProblem);

    setSaving(true);
    try {
      const { data, error: rpcError } = await supabase().rpc("buy_used_phone", {
        p_client_id: clientId,
        p_model_id: phone.model_id,
        p_imei: phone.imei,
        p_imei2: phone.imei2 || null,
        p_color: phone.color,
        p_condition_note: phone.condition_note,
        p_price: value,
        p_method_id: method.id,
        p_reference_no: reference || null,
        p_customer: !customerOn
          ? null
          : customer.kind === "existing"
            ? { id: customer.customer.id }
            : { name: customer.name, phone: customer.phone },
        p_note: note,
      });
      if (rpcError) return setError(errorMessage(rpcError, t));
      // تكلفة إضافية (إصلاح، ضريبة…) تُضاف إلى تكلفة الهاتف (القسم 11.9)
      const phoneId = (data as { phone_id?: string }).phone_id;
      if (extra.on && phoneId) {
        try {
          await saveExtraCost([phoneId], extra, true);
        } catch (err) {
          setError(`${t("extraCost.failedAfterSave")} ${errorMessage(err, t)}`);
        }
      }
      setExtra(EMPTY_EXTRA_COST);
      setDone(value);
      setPhone(EMPTY_OLD_PHONE);
      setPrice("");
      setReference("");
      setNote("");
      setCustomerOn(false);
      setClientId(crypto.randomUUID());
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen>
      <AppHeader title={t("buyUsed.title")} />
      <p className="mb-4 text-sm text-muted">{t("buyUsed.hint")}</p>
      {done != null && (
        <div className="mb-4 flex flex-col gap-2">
          <Alert tone="info">{t("buyUsed.saved", { amount: formatMoney(done, t) })}</Alert>
          <Link href="/stock" className="text-sm text-primary underline">
            {t("home.stock")}
          </Link>
        </div>
      )}
      <form onSubmit={submit} className="flex flex-col gap-5">
        <OldPhoneForm
          value={phone}
          onChange={setPhone}
          models={models}
          shopId={session.shop.id}
          onModelAdded={(m) => setModels((l) => [...(l ?? []), m])}
        />
        <Field label={t("buyUsed.price")}>
          <input required dir="ltr" inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value)} className={inputClass} />
        </Field>
        <Field label={t("buyUsed.paidFrom")}>
          <select value={methodId} onChange={(e) => setMethodId(e.target.value)} className={inputClass}>
            {methods.map((m) => (
              <option key={m.id} value={m.id}>
                {labelOf(m, t, "paymentMethods")}
              </option>
            ))}
          </select>
        </Field>
        {method?.kind === "app" && (
          <Field label={`${t("sale.reference")} (${t("common.optional")})`}>
            <input dir="ltr" value={reference} onChange={(e) => setReference(e.target.value)} className={inputClass} />
          </Field>
        )}
        {can(session.staff, "receive_stock") && (
          <ExtraCostFields value={extra} onChange={setExtra} methods={allMethods} started />
        )}
        <label className="flex min-h-10 items-center gap-2">
          <input type="checkbox" checked={customerOn} onChange={(e) => setCustomerOn(e.target.checked)} className="size-5" />
          {t("buyUsed.seller")}
        </label>
        {customerOn && <CustomerPicker value={customer} onChange={setCustomer} nameRequired={false} />}
        <Field label={`${t("common.note")} (${t("common.optional")})`}>
          <input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
        </Field>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" disabled={saving}>
          {saving ? t("common.saving") : t("buyUsed.confirm")}
        </Button>
      </form>
    </Screen>
  );
}

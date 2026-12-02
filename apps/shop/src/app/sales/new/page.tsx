"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { Icon } from "@/components/Icon";
import { CustomerPicker, type CustomerChoice } from "@/components/CustomerPicker";
import { ImeiScanner } from "@/components/ImeiScanner";
import { EMPTY_OLD_PHONE, OldPhoneForm, oldPhoneError, type OldPhone } from "@/components/OldPhoneForm";
import { Sheet } from "@/components/Sheet";
import { Alert, Button, Field, Loading, Screen, inputClass } from "@/components/ui";
import { WarrantyPicker, warrantyUntil, type Warranty } from "@/components/WarrantyPicker";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage, labelOf } from "@/i18n/labels";
import {
  loadAccessories,
  loadBatches,
  loadCustomerCredit,
  loadModels,
  loadPaymentMethods,
  loadPhonesInStock,
  modelLabel,
  type Accessory,
  type Model,
  type PaymentMethod,
  type Phone,
} from "@/lib/data";
import { formatMoney, formatNumber, parseAmount } from "@/lib/format";
import { isOffline } from "@/lib/network";
import { listOutbox, reservedStock, runOrQueue } from "@/lib/offline";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/useSession";

// البيع (القسم 2.8 و2.9 و6): منتجات ← سعر فعلي لكل سطر، وضريبة وضمان اختياريان ← أسطر الدفع ← الزبون ← الوصل.

type Line =
  | { key: string; kind: "phone"; phone: Phone; label: string; price: string; warranty: Warranty; taxOn: boolean; tax: string; taxMethod: string }
  | { key: string; kind: "accessory"; accessory: Accessory; available: number; qty: string; price: string; warranty: Warranty };

interface PayLine {
  method: PaymentMethod;
  amount: string;
  reference: string;
}

interface Catalog {
  models: Model[];
  phones: Phone[];
  accessories: Accessory[];
  stock: Record<string, number>;
  methods: PaymentMethod[];
}

const EMPTY_CUSTOMER: CustomerChoice = { kind: "new", name: "", phone: "" };

function lineTotal(l: Line): number | null {
  const price = parseAmount(l.price);
  if (price == null) return null;
  if (l.kind === "phone") return price;
  const qty = parseAmount(l.qty);
  return qty ? price * qty : null;
}

export default function NewSalePage() {
  const router = useRouter();
  const { t } = useI18n();
  const { session } = useSession("app");

  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [payments, setPayments] = useState<PayLine[]>([]);
  const [customerOn, setCustomerOn] = useState(false);
  const [customer, setCustomer] = useState<CustomerChoice>(EMPTY_CUSTOMER);
  const [dueDate, setDueDate] = useState("");
  const [debtNote, setDebtNote] = useState("");
  const [oldPhone, setOldPhone] = useState<OldPhone>(EMPTY_OLD_PHONE);
  const [note, setNote] = useState("");
  const [picker, setPicker] = useState<"phone" | "accessory" | "tradeIn" | null>(null);
  const [message, setMessage] = useState<{ tone: "danger" | "info"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [clientId, setClientId] = useState(() => crypto.randomUUID());
  const [credit, setCredit] = useState<{ customerId: string; amount: number } | null>(null);
  // بيعة حُفظت في الجهاز بلا إنترنت (11.14): رقم الوصل بعد الإرسال
  const [queued, setQueued] = useState<number | null>(null);

  // رصيد الزبون المختار: يظهر «رصيد الزبون» كطريقة دفع إن كان له رصيد (القسم 11.7)
  const chosenCustomerId = customer.kind === "existing" ? customer.customer.id : null;
  useEffect(() => {
    if (!chosenCustomerId) return;
    let cancelled = false;
    loadCustomerCredit(chosenCustomerId)
      .then((amount) => !cancelled && setCredit({ customerId: chosenCustomerId, amount }))
      .catch(() => !cancelled && setCredit(null));
    return () => {
      cancelled = true;
    };
  }, [chosenCustomerId]);
  const creditAmount = credit && credit.customerId === chosenCustomerId && (customerOn || payments.length > 0) ? credit.amount : 0;

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    (async () => {
      try {
        const [models, phones, accessories, batches, methods, outbox] = await Promise.all([
          loadModels(),
          loadPhonesInStock(),
          loadAccessories(),
          loadBatches(),
          loadPaymentMethods(),
          listOutbox(),
        ]);
        if (cancelled) return;
        // ما في بيعات لم تُرسل بعد لا يُباع مرة ثانية
        const reserved = reservedStock(outbox);
        const stock: Record<string, number> = {};
        for (const b of batches) stock[b.accessory_id] = (stock[b.accessory_id] ?? 0) + b.quantity_remaining;
        for (const [id, qty] of reserved.accessories) stock[id] = Math.max(0, (stock[id] ?? 0) - qty);
        setCatalog({ models, phones: phones.filter((p) => !reserved.phones.has(p.id)), accessories, stock, methods });
      } catch (err) {
        if (!cancelled) setLoadError(errorMessage(err, t));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session, t, queued]);

  const modelOf = useCallback((id: string) => catalog?.models.find((m) => m.id === id), [catalog]);

  const addPhone = useCallback(
    (phone: Phone) => {
      if (lines.some((l) => l.kind === "phone" && l.phone.id === phone.id)) {
        setMessage({ tone: "danger", text: t("errors.duplicate_phone", { value: phone.imei }) });
        return;
      }
      const model = modelOf(phone.model_id);
      setLines((ls) => [
        ...ls,
        {
          key: phone.id,
          kind: "phone",
          phone,
          label: model ? modelLabel(model) : phone.imei,
          price: phone.suggested_price?.toString() ?? "",
          warranty: { kind: "none" },
          taxOn: false,
          tax: "",
          taxMethod: "",
        },
      ]);
      setMessage({ tone: "info", text: t("sale.added", { value: model ? modelLabel(model) : phone.imei }) });
      setPicker(null);
    },
    [lines, modelOf, t],
  );

  const onScan = useCallback(
    (imei: string) => {
      const phone = catalog?.phones.find((p) => p.imei === imei || p.imei2 === imei);
      if (!phone) {
        setMessage({ tone: "danger", text: t("errors.phone_not_in_stock", { value: imei }) });
        return;
      }
      addPhone(phone);
    },
    [catalog, addPhone, t],
  );

  const total = useMemo(() => lines.reduce((s, l) => s + (lineTotal(l) ?? 0), 0), [lines]);
  const paid = useMemo(() => payments.reduce((s, p) => s + (parseAmount(p.amount) ?? 0), 0), [payments]);

  if (queued != null) {
    return (
      <Screen>
        <AppHeader title={t("sale.title")} />
        <Alert tone="info">{t("offline.saleQueued", { amount: formatMoney(queued, t) })}</Alert>
        <div className="mt-4 grid gap-2">
          <Button
            onClick={() => {
              setQueued(null);
              setLines([]);
              setPayments([]);
              setCustomerOn(false);
              setCustomer(EMPTY_CUSTOMER);
              setDueDate("");
              setDebtNote("");
              setNote("");
              setMessage(null);
            }}
          >
            {t("sale.newSale")}
          </Button>
          <Link href="/outbox" className="flex min-h-12 items-center justify-center rounded-xl border border-border">
            {t("offline.outboxTitle")}
          </Link>
        </div>
      </Screen>
    );
  }

  if (!session || (!catalog && !loadError)) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }
  if (!catalog) {
    return (
      <Screen>
        <AppHeader title={t("sale.title")} />
        <Alert>{loadError}</Alert>
      </Screen>
    );
  }

  const staff = session.staff;
  const canBuyUsed = can(staff, "buy_used");
  const moneyMethods = catalog.methods.filter((m) => m.is_enabled && (m.kind === "cash" || m.kind === "app"));
  const payMethods = catalog.methods.filter(
    (m) =>
      m.is_enabled &&
      m.kind !== "loan_offset" &&
      (m.kind !== "trade_in" || canBuyUsed) &&
      (m.kind !== "customer_credit" || creditAmount > 0),
  );
  const remaining = total - paid;
  const hasDebt = payments.some((p) => p.method.kind === "debt");
  const tradeLine = payments.find((p) => p.method.kind === "trade_in");
  const inCart = new Set(lines.filter((l) => l.kind === "phone").map((l) => (l as { phone: Phone }).phone.id));

  const updateLine = (key: string, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? ({ ...l, ...patch } as Line) : l)));

  function addPayment(method: PaymentMethod) {
    if (payments.some((p) => p.method.id === method.id)) return;
    setPayments((ps) => [...ps, { method, amount: remaining > 0 ? String(remaining) : "", reference: "" }]);
    if (method.kind === "debt") setCustomerOn(true);
    if (method.kind === "trade_in") setPicker("tradeIn");
  }

  function validate(): string | null {
    if (lines.length === 0) return t("errors.empty_sale");
    for (const l of lines) {
      if (lineTotal(l) == null) return t("errors.invalid_amount");
      if (l.kind === "accessory" && (parseAmount(l.qty) ?? 0) > l.available) return t("errors.insufficient_stock", { value: l.accessory.name });
      if (l.kind === "phone" && l.taxOn && (!parseAmount(l.tax) || !l.taxMethod)) return t("errors.tax_method_required");
      if (l.warranty.kind === "date" && !l.warranty.date) return t("errors.invalid_warranty");
    }
    if (payments.some((p) => !parseAmount(p.amount))) return t("errors.invalid_amount");
    if (paid !== total) return t("errors.payments_mismatch");
    if (hasDebt && (customer.kind === "new" ? !customer.name.trim() : !customer.customer.name)) return t("errors.customer_name_required");
    const creditLine = payments.find((p) => p.method.kind === "customer_credit");
    if (creditLine && (parseAmount(creditLine.amount) ?? 0) > creditAmount) return t("errors.insufficient_credit");
    if (tradeLine) return oldPhoneError(oldPhone, t);
    return null;
  }

  async function submit() {
    setMessage(null);
    const problem = validate();
    if (problem) return setMessage({ tone: "danger", text: problem });

    const customerPayload =
      !customerOn && !hasDebt
        ? null
        : customer.kind === "existing"
          ? { id: customer.customer.id }
          : customer.name.trim() || customer.phone.trim()
            ? { name: customer.name, phone: customer.phone }
            : null;

    // المبادلة تحتاج إنترنت (11.14)
    if (tradeLine && isOffline()) return setMessage({ tone: "danger", text: t("offline.needsInternet") });

    setSaving(true);
    try {
      const args = {
        p_client_id: clientId,
        p_items: lines.map((l) =>
          l.kind === "phone"
            ? {
                type: "phone",
                phone_id: l.phone.id,
                unit_price: parseAmount(l.price),
                tax: l.taxOn ? parseAmount(l.tax) : null,
                tax_method_id: l.taxOn ? l.taxMethod : null,
                warranty_until: warrantyUntil(l.warranty),
              }
            : {
                type: "accessory",
                accessory_id: l.accessory.id,
                quantity: parseAmount(l.qty),
                unit_price: parseAmount(l.price),
                warranty_until: warrantyUntil(l.warranty),
              },
        ),
        p_payments: payments.map((p) => ({ method_id: p.method.id, amount: parseAmount(p.amount), reference_no: p.reference || null })),
        p_customer: customerPayload,
        p_debt: hasDebt ? { due_date: dueDate || null, note: debtNote || null } : null,
        p_trade_in: tradeLine
          ? {
              model_id: oldPhone.model_id,
              imei: oldPhone.imei,
              imei2: oldPhone.imei2 || null,
              color: oldPhone.color,
              condition_note: oldPhone.condition_note,
            }
          : null,
        p_note: note,
      };
      if (tradeLine) {
        const { data, error } = await supabase().rpc("create_sale", args);
        if (error) return setMessage({ tone: "danger", text: errorMessage(error, t) });
        setClientId(crypto.randomUUID());
        router.push(`/sales/receipt?id=${(data as { sale_id: string }).sale_id}`);
        return;
      }
      const r = await runOrQueue<{ sale_id: string }>("create_sale", args, "sale", { amount: total });
      setClientId(crypto.randomUUID());
      if (r.queued) {
        setQueued(total);
        return;
      }
      router.push(`/sales/receipt?id=${r.data.sale_id}`);
    } catch (err) {
      setMessage({ tone: "danger", text: errorMessage(err, t) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen>
      <AppHeader title={t("sale.title")} />

      {/* ---------- المنتجات ---------- */}
      <section className="flex flex-col gap-3">
        <ImeiScanner onDetect={onScan} />
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={() => setPicker("phone")} className="flex items-center justify-center gap-2 text-sm">
            <Icon name="phone" className="size-5 text-accent" />
            {t("sale.pickPhone")}
          </Button>
          <Button variant="secondary" onClick={() => setPicker("accessory")} className="flex items-center justify-center gap-2 text-sm">
            <Icon name="cable" className="size-5 text-accent" />
            {t("sale.pickAccessory")}
          </Button>
        </div>
        {message && <Alert tone={message.tone}>{message.text}</Alert>}

        {lines.length === 0 ? (
          <p className="text-sm text-muted">{t("sale.empty")}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {lines.map((l) => (
              <li key={l.key} className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold" dir="auto">{l.kind === "phone" ? l.label : l.accessory.name}</p>
                    {l.kind === "phone" ? (
                      <p className="font-mono text-xs text-muted" dir="ltr">{l.phone.imei}{l.phone.color ? ` · ${l.phone.color}` : ""}</p>
                    ) : (
                      <p className="text-xs text-muted">{t("accessories.inStock", { count: formatNumber(l.available) })}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                    aria-label={t("common.remove")}
                    className="flex size-9 shrink-0 items-center justify-center rounded-lg text-muted"
                  >
                    ✕
                  </button>
                </div>
                <div className="flex gap-2">
                  {l.kind === "accessory" && (
                    <Field label={t("accessories.quantity")}>
                      <input dir="ltr" inputMode="numeric" value={l.qty} onChange={(e) => updateLine(l.key, { qty: e.target.value })} className={`${inputClass} w-20`} />
                    </Field>
                  )}
                  <div className="flex-1">
                    <Field
                      label={l.kind === "phone" ? t("sale.price") : t("sale.unitPrice")}
                      hint={
                        (l.kind === "phone" ? l.phone.suggested_price : l.accessory.suggested_price) != null
                          ? t("sale.suggested", { price: formatMoney(l.kind === "phone" ? l.phone.suggested_price : l.accessory.suggested_price, t) })
                          : undefined
                      }
                    >
                      <input dir="ltr" inputMode="numeric" value={l.price} onChange={(e) => updateLine(l.key, { price: e.target.value })} className={inputClass} />
                    </Field>
                  </div>
                </div>
                <WarrantyPicker value={l.warranty} onChange={(w) => updateLine(l.key, { warranty: w })} />
                {l.kind === "phone" && (
                  <div className="flex flex-col gap-2">
                    <label className="flex min-h-10 items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={l.taxOn}
                        onChange={(e) => updateLine(l.key, { taxOn: e.target.checked, taxMethod: l.taxMethod || moneyMethods[0]?.id || "" })}
                        className="size-5"
                      />
                      {t("sale.taxPaidByShop")}
                    </label>
                    {l.taxOn && (
                      <div className="flex gap-2">
                        <input
                          dir="ltr"
                          inputMode="numeric"
                          placeholder={t("sale.taxAmount")}
                          value={l.tax}
                          onChange={(e) => updateLine(l.key, { tax: e.target.value })}
                          className={`${inputClass} flex-1`}
                        />
                        <select
                          value={l.taxMethod}
                          onChange={(e) => updateLine(l.key, { taxMethod: e.target.value })}
                          aria-label={t("sale.taxMethod")}
                          className={`${inputClass} flex-1`}
                        >
                          {moneyMethods.map((m) => (
                            <option key={m.id} value={m.id}>
                              {labelOf(m, t, "paymentMethods")}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ---------- الدفع ---------- */}
      <section className="mt-6 flex flex-col gap-3">
        <h2 className="px-1 text-xs font-medium tracking-wide text-muted">{t("sale.payments")}</h2>
        <div className="flex flex-wrap gap-2">
          {payMethods.map((m) => (
            <button
              key={m.id}
              type="button"
              disabled={payments.some((p) => p.method.id === m.id)}
              onClick={() => addPayment(m)}
              className="min-h-10 rounded-full border border-dashed border-border px-3.5 text-sm disabled:opacity-40"
            >
              + {labelOf(m, t, "paymentMethods")}
              {m.kind === "customer_credit" && <span className="ms-1 text-xs opacity-80">({formatMoney(creditAmount, t)})</span>}
            </button>
          ))}
        </div>
        {payments.map((p, i) => (
          <div key={p.method.id} className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 font-semibold">
                <span
                  aria-hidden
                  className={`size-2.5 rounded-full ${p.method.kind === "debt" ? "bg-danger" : p.method.kind === "app" ? "bg-gold-bright" : "bg-primary"}`}
                />
                {labelOf(p.method, t, "paymentMethods")}
              </span>
              <button
                type="button"
                onClick={() => setPayments((ps) => ps.filter((_, j) => j !== i))}
                aria-label={t("common.remove")}
                className="flex size-9 items-center justify-center rounded-lg text-muted"
              >
                ✕
              </button>
            </div>
            <input
              dir="ltr"
              inputMode="numeric"
              value={p.amount}
              onChange={(e) => setPayments((ps) => ps.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))}
              className={inputClass}
              aria-label={t("debts.amount")}
            />
            {p.method.kind === "app" && (
              <input
                dir="ltr"
                value={p.reference}
                onChange={(e) => setPayments((ps) => ps.map((x, j) => (j === i ? { ...x, reference: e.target.value } : x)))}
                placeholder={`${t("sale.reference")} (${t("common.optional")})`}
                className={inputClass}
              />
            )}
            {p.method.kind === "trade_in" && (
              <button type="button" onClick={() => setPicker("tradeIn")} className="min-h-10 rounded-lg border border-border px-3 text-start text-sm">
                {oldPhone.model_id && oldPhone.imei
                  ? `${modelOf(oldPhone.model_id) ? modelLabel(modelOf(oldPhone.model_id)!) : ""} · ${oldPhone.imei}`
                  : t("sale.tradeInDetails")}
              </button>
            )}
          </div>
        ))}
        <p className={`flex items-center gap-1.5 text-sm font-semibold ${remaining === 0 ? "text-info" : "text-warning"}`}>
          {remaining === 0 && total > 0 && <Icon name="check" className="size-5" />}
          {remaining === 0 ? t("sale.balanced") : remaining > 0 ? t("sale.remaining", { amount: formatMoney(remaining, t) }) : t("sale.overpaid", { amount: formatMoney(-remaining, t) })}
        </p>
      </section>

      {/* ---------- الزبون والدين ---------- */}
      <section className="mt-6 flex flex-col gap-3">
        {!hasDebt && (
          <label className="flex min-h-10 items-center gap-2">
            <input type="checkbox" checked={customerOn} onChange={(e) => setCustomerOn(e.target.checked)} className="size-5" />
            {t("sale.addCustomer")}
          </label>
        )}
        {(customerOn || hasDebt) && (
          <>
            <h2 className="font-semibold">{hasDebt ? t("sale.debtCustomer") : t("receipt.customer")}</h2>
            <CustomerPicker value={customer} onChange={setCustomer} nameRequired={hasDebt} />
          </>
        )}
        {hasDebt && (
          <>
            <Field label={`${t("sale.dueDate")} (${t("common.optional")})`}>
              <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={inputClass} />
            </Field>
            <Field label={`${t("sale.debtNote")} (${t("common.optional")})`}>
              <input value={debtNote} onChange={(e) => setDebtNote(e.target.value)} className={inputClass} />
            </Field>
          </>
        )}
        <Field label={`${t("common.note")} (${t("common.optional")})`}>
          <input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
        </Field>
      </section>

      {/* المجموع وزر التأكيد ثابتان في الأسفل (تصميم سكولكا) */}
      <div className="h-24" aria-hidden />
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto flex max-w-md items-center gap-3 px-4 pt-3">
          <div className="min-w-0 flex-1">
            <span className="block text-xs text-muted">{t("receipt.total")}</span>
            <span className="block truncate text-xl font-bold tabular-nums">{formatMoney(total, t)}</span>
          </div>
          <Button onClick={() => void submit()} disabled={saving || lines.length === 0} className="flex items-center gap-2 px-5">
            <Icon name="check" className="size-5" />
            {saving ? t("common.saving") : t("sale.confirmShort")}
          </Button>
        </div>
      </div>

      {/* ---------- النوافذ ---------- */}
      {picker === "phone" && (
        <PhonePicker
          phones={catalog.phones.filter((p) => !inCart.has(p.id))}
          models={catalog.models}
          onPick={addPhone}
          onClose={() => setPicker(null)}
        />
      )}
      {picker === "accessory" && (
        <Sheet title={t("sale.pickAccessory")} onClose={() => setPicker(null)}>
          <ul className="flex flex-col gap-2">
            {catalog.accessories
              .filter((a) => (catalog.stock[a.id] ?? 0) > 0 && !lines.some((l) => l.kind === "accessory" && l.accessory.id === a.id))
              .map((a) => (
                <li key={a.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setLines((ls) => [
                        ...ls,
                        {
                          key: a.id,
                          kind: "accessory",
                          accessory: a,
                          available: catalog.stock[a.id] ?? 0,
                          qty: "1",
                          price: a.suggested_price?.toString() ?? "",
                          warranty: { kind: "none" },
                        },
                      ]);
                      setPicker(null);
                    }}
                    className="flex min-h-12 w-full items-center justify-between gap-2 rounded-xl border border-border px-4 text-start"
                  >
                    <span>
                      {a.name} <span className="text-sm text-muted">· {a.category}</span>
                    </span>
                    <span className="text-sm text-muted">{formatNumber(catalog.stock[a.id] ?? 0)}</span>
                  </button>
                </li>
              ))}
          </ul>
        </Sheet>
      )}
      {picker === "tradeIn" && (
        <Sheet title={t("sale.tradeInTitle")} onClose={() => setPicker(null)}>
          <p className="mb-3 text-sm text-muted">{t("sale.tradeInHint")}</p>
          <OldPhoneForm
            value={oldPhone}
            onChange={setOldPhone}
            models={catalog.models}
            shopId={session.shop.id}
            onModelAdded={(m) => setCatalog((c) => (c ? { ...c, models: [...c.models, m] } : c))}
          />
          <Button onClick={() => setPicker(null)} className="mt-4 w-full">
            {t("common.done")}
          </Button>
        </Sheet>
      )}
    </Screen>
  );
}

function PhonePicker({ phones, models, onPick, onClose }: { phones: Phone[]; models: Model[]; onPick: (p: Phone) => void; onClose: () => void }) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const label = (p: Phone) => {
    const m = models.find((x) => x.id === p.model_id);
    return m ? modelLabel(m) : "";
  };
  const q = query.trim().toLowerCase();
  const list = (q ? phones.filter((p) => `${label(p)} ${p.imei} ${p.color ?? ""}`.toLowerCase().includes(q)) : phones).slice(0, 80);

  return (
    <Sheet title={t("sale.pickPhone")} onClose={onClose}>
      <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("models.search")} className={`${inputClass} mb-3`} />
      {list.length === 0 ? (
        <p className="text-sm text-muted">{t("stock.noPhones")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => onPick(p)} className="flex w-full flex-col items-start rounded-xl border border-border px-4 py-2 text-start">
                <span className="font-semibold" dir="ltr">{label(p)}</span>
                <span className="font-mono text-xs text-muted" dir="ltr">
                  {p.imei}
                  {p.color ? ` · ${p.color}` : ""}
                </span>
                <span className="text-sm">{formatMoney(p.suggested_price, t)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

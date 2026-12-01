"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { can, isValidImei } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { ModelPicker } from "@/components/ModelPicker";
import { Sheet } from "@/components/Sheet";
import { Alert, Button, Field, Loading, Screen, inputClass } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import {
  loadAccessories,
  loadBatches,
  loadModels,
  loadPaymentMethods,
  loadPhonesInStock,
  modelLabel,
  type PaymentMethod,
  type Accessory,
  type Batch,
  type Model,
  type Phone,
} from "@/lib/data";
import { entryDateToTimestamp, formatDate, formatMoney, formatNumber, parseAmount } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/useSession";
import { ExtraCostFields, extraCostError, saveExtraCost, type ExtraCost } from "@/components/ExtraCostFields";
import { VoidSheet } from "@/components/VoidSheet";
import { EditCostSheet, type CostTarget } from "@/components/EditCostSheet";

// صفحة البضاعة (القسم 2.7): الهواتف مجمّعة حسب الموديل + الذاكرة، والإكسسوارات بالدفعات.
// التكلفة تظهر فقط لمن يحق له (تأتي null من قاعدة البيانات لغيره).
// المالك: يعدّل السعر المقترح في أي وقت، ويعدّل ويحذف في وضع الإعداد فقط (القسم 2.3 و11.2).

interface PhoneCost {
  id: string;
  phone_id: string;
  kind: "tax" | "repair" | "other";
  amount: number;
  note: string | null;
  created_at: string;
  staff_id: string;
  voided_at: string | null;
}

interface StockData {
  models: Model[];
  phones: Phone[];
  accessories: Accessory[];
  batches: Batch[];
  methods: PaymentMethod[];
  /** التكاليف الإضافية (القسم 11.9): لمن يرى التكلفة فقط. */
  costs: PhoneCost[];
}

type Editing =
  | { kind: "phone"; phone: Phone }
  | { kind: "phonePrice"; phone: Phone }
  | { kind: "accessory"; accessory: Accessory }
  | { kind: "batch"; batch: Batch; accessory: Accessory }
  | { kind: "addCost"; phone: Phone }
  | { kind: "voidCost"; cost: PhoneCost }
  | { kind: "editCost"; target: CostTarget };

export default function StockPage() {
  const { t, locale } = useI18n();
  const { session } = useSession("app");
  const [data, setData] = useState<StockData | null>(null);
  const [tab, setTab] = useState<"phones" | "accessories">("phones");
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    (async () => {
      try {
        const seesCost = can(session.staff, "view_cost");
        const [models, phones, accessories, batches, methods, costs] = await Promise.all([
          loadModels(),
          loadPhonesInStock(),
          loadAccessories(),
          loadBatches(),
          loadPaymentMethods(),
          seesCost
            ? supabase()
                .from("phone_costs")
                .select("id, phone_id, kind, amount, note, created_at, staff_id, voided_at")
                .is("voided_at", null)
                .order("created_at")
                .then((r) => {
                  if (r.error) throw r.error;
                  return (r.data ?? []) as PhoneCost[];
                })
            : Promise.resolve([] as PhoneCost[]),
        ]);
        if (!cancelled) setData({ models, phones, accessories, batches, methods, costs });
      } catch (err) {
        if (!cancelled) setLoadError(errorMessage(err, t));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session, version, t]);

  const reload = useCallback(() => {
    setEditing(null);
    setVersion((v) => v + 1);
  }, []);

  const groups = useMemo(() => {
    if (!data) return [];
    const byModel = new Map<string, Phone[]>();
    for (const p of data.phones) byModel.set(p.model_id, [...(byModel.get(p.model_id) ?? []), p]);
    return [...byModel.entries()]
      .map(([modelId, phones]) => {
        const model = data.models.find((m) => m.id === modelId);
        const prices = phones.map((p) => p.suggested_price).filter((v): v is number => v != null);
        return {
          modelId,
          label: model ? modelLabel(model) : "—",
          phones,
          min: prices.length ? Math.min(...prices) : null,
          max: prices.length ? Math.max(...prices) : null,
        };
      })
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [data]);

  if (!session || (!data && !loadError)) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  const staff = session.staff;
  const setup = !session.shop.started;
  const canCost = can(staff, "view_cost");
  const canPrice = can(staff, "set_suggested_price");
  const canEdit = setup && can(staff, "edit_setup_product");
  const canReceive = can(staff, "receive_stock");
  // تعديل التكلفة بعد البدء (القسم 2.14). في وضع الإعداد يُعدَّل المنتج كاملاً.
  const canEditCost = !setup && can(staff, "edit_cost");

  function priceRange(min: number | null, max: number | null) {
    if (min == null || max == null) return t("stock.noPrice");
    if (min === max) return formatMoney(min, t);
    return t("stock.priceRange", { min: formatMoney(min, t), max: formatMoney(max, t) });
  }

  return (
    <Screen>
      <AppHeader
        title={t("home.stock")}
        action={
          !setup && can(staff, "stock_count") ? (
            <Link href="/stock/count" className="flex min-h-11 items-center rounded-xl border border-border px-3 text-sm font-semibold">
              {t("count.title")}
            </Link>
          ) : undefined
        }
      />
      {loadError && <Alert>{loadError}</Alert>}

      <div role="tablist" className="mb-4 grid grid-cols-2 gap-1 rounded-xl border border-border p-1">
        {(["phones", "accessories"] as const).map((k) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className="min-h-10 rounded-lg aria-selected:bg-foreground aria-selected:text-background"
          >
            {t(`stock.tabs.${k}`)}
          </button>
        ))}
      </div>

      {data && tab === "phones" && (
        <section className="flex flex-col gap-3">
          {canReceive && (
            <Link href="/stock/phones/new" className="flex min-h-12 items-center justify-center rounded-xl bg-primary font-semibold text-on-primary">
              {setup ? t("home.enterPhones") : t("home.receivePhones")}
            </Link>
          )}
          {groups.length === 0 && <p className="text-muted">{t("stock.noPhones")}</p>}
          {groups.map((g) => (
            <div key={g.modelId} className="rounded-xl border border-border">
              <button
                type="button"
                aria-expanded={open === g.modelId}
                onClick={() => setOpen(open === g.modelId ? null : g.modelId)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-start"
              >
                <span className="min-w-0">
                  <span className="block truncate font-semibold" dir="ltr">{g.label}</span>
                  <span className="text-sm text-muted">{priceRange(g.min, g.max)}</span>
                </span>
                <span className="shrink-0 rounded-full bg-surface px-3 py-1 text-sm font-semibold">
                  {t("stock.pieces", { count: formatNumber(g.phones.length) })}
                </span>
              </button>
              {open === g.modelId && (
                <ul className="flex flex-col divide-y divide-border border-t border-border">
                  {g.phones.map((p) => (
                    <li key={p.id} className="px-4 py-3 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono" dir="ltr">{p.imei}</span>
                        <span className="font-semibold">{formatMoney(p.suggested_price, t)}</span>
                      </div>
                      {p.imei2 && <p className="font-mono text-muted" dir="ltr">{p.imei2}</p>}
                      <p className="mt-1 text-muted">
                        {[p.color, t(`phones.conditions.${p.condition}`), p.condition_note, t(`stock.sources.${p.source}`), formatDate(p.received_at, locale)]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      {canCost && (
                        <p className="text-muted">
                          {t("phones.cost")}: {p.cost == null ? <span className="text-warning">{t("stock.noCost")}</span> : formatMoney(p.cost, t)}
                        </p>
                      )}
                      {canCost &&
                        data.costs
                          .filter((c) => c.phone_id === p.id)
                          .map((c) => (
                            <p key={c.id} className="text-muted">
                              + {t(`extraCost.kinds.${c.kind}`)}: {formatMoney(c.amount, t)}
                              {c.note && ` · ${c.note}`}
                              {can(staff, "void", { createdBy: c.staff_id, createdAt: c.created_at }) && (
                                <button type="button" onClick={() => setEditing({ kind: "voidCost", cost: c })} className="ms-2 text-danger underline">
                                  {t("void.action")}
                                </button>
                              )}
                            </p>
                          ))}
                      {(canPrice || canEdit || canReceive || canEditCost) && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {canEditCost && (
                            <button
                              type="button"
                              onClick={() =>
                                setEditing({
                                  kind: "editCost",
                                  target: {
                                    kind: "phone",
                                    id: p.id,
                                    title: g.label,
                                    subtitle: p.imei,
                                    cost: p.cost,
                                    extraCosts: data.costs.filter((c) => c.phone_id === p.id).reduce((s, c) => s + c.amount, 0),
                                  },
                                })
                              }
                              className="rounded-lg border border-border px-3 py-1.5"
                            >
                              {p.cost == null ? t("costs.complete") : t("costs.edit")}
                            </button>
                          )}
                          {canReceive && (
                            <button type="button" onClick={() => setEditing({ kind: "addCost", phone: p })} className="rounded-lg border border-border px-3 py-1.5">
                              {t("extraCost.add")}
                            </button>
                          )}
                          {canPrice && (
                            <button type="button" onClick={() => setEditing({ kind: "phonePrice", phone: p })} className="rounded-lg border border-border px-3 py-1.5">
                              {t("stock.editPrice")}
                            </button>
                          )}
                          {canEdit && (
                            <button type="button" onClick={() => setEditing({ kind: "phone", phone: p })} className="rounded-lg border border-border px-3 py-1.5">
                              {t("common.edit")}
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </section>
      )}

      {data && tab === "accessories" && (
        <section className="flex flex-col gap-3">
          {canReceive && (
            <Link href="/stock/accessories/new" className="flex min-h-12 items-center justify-center rounded-xl bg-primary font-semibold text-on-primary">
              {setup ? t("home.enterAccessories") : t("home.receiveAccessories")}
            </Link>
          )}
          {data.accessories.length === 0 && <p className="text-muted">{t("stock.noAccessories")}</p>}
          {data.accessories.map((a) => {
            const batches = data.batches.filter((b) => b.accessory_id === a.id && b.quantity_remaining > 0);
            const total = batches.reduce((s, b) => s + b.quantity_remaining, 0);
            return (
              <div key={a.id} className="rounded-xl border border-border px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold">{a.name}</p>
                    <p className="text-sm text-muted">
                      {a.category} · {formatMoney(a.suggested_price, t)}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-surface px-3 py-1 text-sm font-semibold">
                    {t("stock.pieces", { count: formatNumber(total) })}
                  </span>
                </div>
                <ul className="mt-2 flex flex-col gap-1 text-sm">
                  {batches.map((b) => (
                    <li key={b.id} className="flex items-center justify-between gap-2 text-muted">
                      <span>
                        {canCost
                          ? t("stock.batchWithCost", {
                              count: formatNumber(b.quantity_remaining),
                              cost: b.unit_cost == null ? t("stock.noCost") : formatMoney(b.unit_cost, t),
                            })
                          : t("stock.batch", { count: formatNumber(b.quantity_remaining) })}
                        {" · "}
                        {formatDate(b.received_at, locale)} · {t(`stock.sources.${b.source}`)}
                      </span>
                      {canEditCost && (
                        <button
                          type="button"
                          onClick={() =>
                            setEditing({
                              kind: "editCost",
                              target: { kind: "batch", id: b.id, title: a.name, subtitle: formatDate(b.received_at, locale), cost: b.unit_cost },
                            })
                          }
                          className="shrink-0 rounded-lg border border-border px-2 py-1 text-foreground"
                        >
                          {b.unit_cost == null ? t("costs.complete") : t("costs.edit")}
                        </button>
                      )}
                      {canEdit && (
                        <button type="button" onClick={() => setEditing({ kind: "batch", batch: b, accessory: a })} className="rounded-lg border border-border px-2 py-1 text-foreground">
                          {t("common.edit")}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
                {(canPrice || canEdit) && (
                  <div className="mt-2 flex gap-2 text-sm">
                    <button type="button" onClick={() => setEditing({ kind: "accessory", accessory: a })} className="rounded-lg border border-border px-3 py-1.5">
                      {canEdit ? t("common.edit") : t("stock.editPrice")}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}

      {editing?.kind === "addCost" && data && (
        <AddCostSheet phone={editing.phone} methods={data.methods} started={!setup} onClose={() => setEditing(null)} onSaved={reload} />
      )}
      {editing?.kind === "voidCost" && (
        <VoidSheet
          title={t("void.title")}
          description={t("extraCost.voidHint", { kind: t(`extraCost.kinds.${editing.cost.kind}`), amount: formatMoney(editing.cost.amount, t) })}
          rpc="void_phone_cost"
          args={{ p_phone_cost_id: editing.cost.id }}
          onClose={() => setEditing(null)}
          onDone={reload}
        />
      )}
      {editing?.kind === "editCost" && <EditCostSheet target={editing.target} onClose={() => setEditing(null)} onSaved={reload} />}
      {editing?.kind === "phonePrice" && (
        <PhonePriceSheet phone={editing.phone} onClose={() => setEditing(null)} onSaved={reload} />
      )}
      {editing?.kind === "phone" && data && (
        <PhoneEditSheet
          phone={editing.phone}
          models={data.models}
          shopId={session.shop.id}
          onClose={() => setEditing(null)}
          onSaved={reload}
        />
      )}
      {editing?.kind === "accessory" && (
        <AccessoryEditSheet accessory={editing.accessory} canEdit={canEdit} canPrice={canPrice} onClose={() => setEditing(null)} onSaved={reload} />
      )}
      {editing?.kind === "batch" && (
        <BatchEditSheet batch={editing.batch} accessory={editing.accessory} canCost={canCost} onClose={() => setEditing(null)} onSaved={reload} />
      )}
    </Screen>
  );
}

// ------------------------------------------------------------------
// نوافذ التعديل
// ------------------------------------------------------------------

function useRpc(onSaved: () => void) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** يعيد true عند النجاح. */
  const run = async (fn: string, args: Record<string, unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      const { error: rpcError } = await supabase().rpc(fn, args);
      if (rpcError) {
        setError(errorMessage(rpcError, t));
        return false;
      }
      onSaved();
      return true;
    } catch (err) {
      setError(errorMessage(err, t));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

function PhonePriceSheet({ phone, onClose, onSaved }: { phone: Phone; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [price, setPrice] = useState(phone.suggested_price?.toString() ?? "");
  const { busy, error, setError, run } = useRpc(onSaved);
  return (
    <Sheet title={t("stock.editPrice")} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const v = parseAmount(price);
          if (v === undefined) return setError(t("errors.invalid_amount"));
          void run("set_phone_price", { p_phone_id: phone.id, p_suggested_price: v });
        }}
        className="flex flex-col gap-4"
      >
        <p className="font-mono text-sm text-muted" dir="ltr">{phone.imei}</p>
        <Field label={t("phones.suggestedPrice")}>
          <input dir="ltr" inputMode="numeric" autoFocus value={price} onChange={(e) => setPrice(e.target.value)} className={inputClass} />
        </Field>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" disabled={busy}>{busy ? t("common.saving") : t("common.save")}</Button>
      </form>
    </Sheet>
  );
}

function PhoneEditSheet({
  phone,
  models: initialModels,
  shopId,
  onClose,
  onSaved,
}: {
  phone: Phone;
  models: Model[];
  shopId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const [models, setModels] = useState(initialModels);
  const [modelId, setModelId] = useState<string | null>(phone.model_id);
  const [imei, setImei] = useState(phone.imei);
  const [imei2, setImei2] = useState(phone.imei2 ?? "");
  const [color, setColor] = useState(phone.color ?? "");
  const [condition, setCondition] = useState(phone.condition);
  const [note, setNote] = useState(phone.condition_note ?? "");
  const [cost, setCost] = useState(phone.cost?.toString() ?? "");
  const [price, setPrice] = useState(phone.suggested_price?.toString() ?? "");
  const [date, setDate] = useState(phone.received_at.slice(0, 10));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { busy, error, setError, run } = useRpc(onSaved);

  function save(e: React.FormEvent) {
    e.preventDefault();
    const c = parseAmount(cost);
    const p = parseAmount(price);
    if (!modelId) return setError(t("phones.chooseModel"));
    if (!isValidImei(imei) || (imei2 && !isValidImei(imei2))) return setError(t("errors.invalid_imei", { value: !isValidImei(imei) ? imei : imei2 }));
    if (c == null) return setError(t("errors.cost_required"));
    if (p === undefined) return setError(t("errors.invalid_amount"));
    void run("update_phone", {
      p_phone_id: phone.id,
      p_model_id: modelId,
      p_imei: imei,
      p_imei2: imei2 || null,
      p_color: color,
      p_condition: condition,
      p_condition_note: condition === "used" ? note : null,
      p_cost: c,
      p_suggested_price: p,
      p_received_at: entryDateToTimestamp(date) ?? new Date().toISOString(),
    });
  }

  return (
    <Sheet title={t("stock.editPhone")} onClose={onClose}>
      <form onSubmit={save} className="flex flex-col gap-4">
        <ModelPicker models={models} shopId={shopId} value={modelId} onChange={(id) => setModelId(id || null)} onModelAdded={(m) => setModels((l) => [...l, m])} />
        <Field label="IMEI">
          <input dir="ltr" inputMode="numeric" maxLength={15} value={imei} onChange={(e) => setImei(e.target.value.replace(/\D/g, ""))} className={`${inputClass} font-mono`} />
        </Field>
        <Field label={`IMEI 2 (${t("common.optional")})`}>
          <input dir="ltr" inputMode="numeric" maxLength={15} value={imei2} onChange={(e) => setImei2(e.target.value.replace(/\D/g, ""))} className={`${inputClass} font-mono`} />
        </Field>
        <Field label={`${t("phones.color")} (${t("common.optional")})`}>
          <input value={color} onChange={(e) => setColor(e.target.value)} className={inputClass} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          {(["new", "used"] as const).map((c) => (
            <button key={c} type="button" aria-pressed={condition === c} onClick={() => setCondition(c)} className="min-h-11 rounded-xl border border-border aria-pressed:bg-primary aria-pressed:text-on-primary">
              {t(`phones.conditions.${c}`)}
            </button>
          ))}
        </div>
        {condition === "used" && <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("phones.conditionNoteHint")} className={inputClass} />}
        <Field label={`${t("phones.cost")} (${t("common.optional")})`}>
          <input dir="ltr" inputMode="numeric" value={cost} onChange={(e) => setCost(e.target.value)} className={inputClass} />
        </Field>
        <Field label={`${t("phones.suggestedPrice")} (${t("common.optional")})`}>
          <input dir="ltr" inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value)} className={inputClass} />
        </Field>
        <Field label={t("stock.entryDate")}>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
        </Field>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" disabled={busy}>{busy ? t("common.saving") : t("common.save")}</Button>
        {confirmDelete ? (
          <div className="flex flex-col gap-2 rounded-xl bg-danger-bg p-3">
            <p className="text-sm text-danger">{t("stock.confirmDeletePhone")}</p>
            <div className="flex gap-2">
              <Button onClick={() => void run("delete_phone", { p_phone_id: phone.id })} disabled={busy} className="flex-1 bg-danger! text-white!">
                {t("common.delete")}
              </Button>
              <Button variant="secondary" onClick={() => setConfirmDelete(false)}>{t("common.cancel")}</Button>
            </div>
          </div>
        ) : (
          <Button variant="ghost" onClick={() => setConfirmDelete(true)} className="text-danger!">
            {t("stock.deletePhone")}
          </Button>
        )}
      </form>
    </Sheet>
  );
}

function AccessoryEditSheet({
  accessory,
  canEdit,
  canPrice,
  onClose,
  onSaved,
}: {
  accessory: Accessory;
  canEdit: boolean;
  canPrice: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(accessory.name);
  const [category, setCategory] = useState(accessory.category);
  const [price, setPrice] = useState(accessory.suggested_price?.toString() ?? "");
  const { busy, error, setError, run } = useRpc(() => {});

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const p = parseAmount(price);
    if (p === undefined) return setError(t("errors.invalid_amount"));
    if (canEdit && (name !== accessory.name || category !== accessory.category)) {
      if (!(await run("update_accessory", { p_accessory_id: accessory.id, p_name: name, p_category: category }))) return;
    }
    if (canPrice && p !== accessory.suggested_price) {
      if (!(await run("set_accessory_price", { p_accessory_id: accessory.id, p_suggested_price: p }))) return;
    }
    onSaved();
  }

  return (
    <Sheet title={accessory.name} onClose={onClose}>
      <form onSubmit={(e) => void save(e)} className="flex flex-col gap-4">
        {canEdit && (
          <>
            <Field label={t("accessories.name")}>
              <input required value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
            </Field>
            <Field label={t("accessories.category")}>
              <input required value={category} onChange={(e) => setCategory(e.target.value)} className={inputClass} />
            </Field>
          </>
        )}
        {canPrice && (
          <Field label={`${t("phones.suggestedPrice")} (${t("common.optional")})`}>
            <input dir="ltr" inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value)} className={inputClass} />
          </Field>
        )}
        {error && <Alert>{error}</Alert>}
        <Button type="submit" disabled={busy}>{busy ? t("common.saving") : t("common.save")}</Button>
      </form>
    </Sheet>
  );
}

function BatchEditSheet({
  batch,
  accessory,
  canCost,
  onClose,
  onSaved,
}: {
  batch: Batch;
  accessory: Accessory;
  canCost: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const [qty, setQty] = useState(String(batch.quantity_initial));
  const [cost, setCost] = useState(batch.unit_cost?.toString() ?? "");
  const [date, setDate] = useState(batch.received_at.slice(0, 10));
  const [note, setNote] = useState(batch.note ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { busy, error, setError, run } = useRpc(onSaved);

  return (
    <Sheet title={accessory.name} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const q = parseAmount(qty);
          const c = parseAmount(cost);
          if (!q) return setError(t("errors.invalid_quantity"));
          if (canCost && c == null) return setError(t("errors.cost_required"));
          void run("update_accessory_batch", {
            p_batch_id: batch.id,
            p_quantity: q,
            p_unit_cost: canCost ? c : batch.unit_cost,
            p_received_at: entryDateToTimestamp(date) ?? new Date().toISOString(),
            p_note: note,
          });
        }}
        className="flex flex-col gap-4"
      >
        <Field label={t("accessories.quantity")}>
          <input dir="ltr" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} className={inputClass} />
        </Field>
        {canCost && (
          <Field label={`${t("accessories.unitCost")} (${t("common.optional")})`}>
            <input dir="ltr" inputMode="numeric" value={cost} onChange={(e) => setCost(e.target.value)} className={inputClass} />
          </Field>
        )}
        <Field label={t("stock.entryDate")}>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
        </Field>
        <Field label={`${t("common.note")} (${t("common.optional")})`}>
          <input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
        </Field>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" disabled={busy}>{busy ? t("common.saving") : t("common.save")}</Button>
        {confirmDelete ? (
          <div className="flex flex-col gap-2 rounded-xl bg-danger-bg p-3">
            <p className="text-sm text-danger">{t("stock.confirmDeleteBatch")}</p>
            <div className="flex gap-2">
              <Button onClick={() => void run("delete_accessory_batch", { p_batch_id: batch.id })} disabled={busy} className="flex-1 bg-danger! text-white!">
                {t("common.delete")}
              </Button>
              <Button variant="secondary" onClick={() => setConfirmDelete(false)}>{t("common.cancel")}</Button>
            </div>
          </div>
        ) : (
          <Button variant="ghost" onClick={() => setConfirmDelete(true)} className="text-danger!">
            {t("stock.deleteBatch")}
          </Button>
        )}
      </form>
    </Sheet>
  );
}

function AddCostSheet({
  phone,
  methods,
  started,
  onClose,
  onSaved,
}: {
  phone: Phone;
  methods: PaymentMethod[];
  started: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const [cost, setCost] = useState<ExtraCost>({
    on: true,
    kind: "repair",
    amount: "",
    methodId: methods.find((m) => m.kind === "cash" && m.is_enabled)?.id ?? "",
    note: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const problem = extraCostError(cost, started, t);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      await saveExtraCost([phone.id], cost, started);
      onSaved();
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={t("extraCost.add")} onClose={onClose}>
      <p className="mb-3 font-mono text-sm text-muted" dir="ltr">{phone.imei}</p>
      <ExtraCostFields value={cost} onChange={(v) => setCost({ ...v, on: true })} methods={methods} started={started} hideToggle />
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

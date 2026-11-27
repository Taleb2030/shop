"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { Alert, Button, Field, Loading, Screen, inputClass } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import { loadAccessories, loadBatches, type Accessory } from "@/lib/data";
import { entryDateToTimestamp, formatMoney, formatNumber, parseAmount, todayIso } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/useSession";

// إدخال الإكسسوارات (القسم 2.6): كل عملية شراء = دفعة منفصلة بعددها وتكلفة القطعة فيها وتاريخها.
// الصنف نص حر مع اقتراحات من أصناف المحل السابقة (القسم 11.5).

export default function NewAccessoryBatchPage() {
  const { t } = useI18n();
  const { session } = useSession("app");

  const [accessories, setAccessories] = useState<Accessory[] | null>(null);
  const [stockByAccessory, setStockByAccessory] = useState<Record<string, number>>({});
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<Accessory | "new" | null>(null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [qty, setQty] = useState("");
  const [unitCost, setUnitCost] = useState("");
  const [price, setPrice] = useState("");
  const [source, setSource] = useState<"supplier" | "capital">("supplier");
  const [date, setDate] = useState(todayIso());
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    if (!session) return;
    // إدخال البضاعة لمن يرى التكلفة فقط، لأن التكلفة إلزامية (القسم 11.9)
    if (!can(session.staff, "receive_stock")) {
      router.replace("/");
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const [acc, batches] = await Promise.all([loadAccessories(), loadBatches()]);
        if (cancelled) return;
        const stock: Record<string, number> = {};
        for (const b of batches) stock[b.accessory_id] = (stock[b.accessory_id] ?? 0) + b.quantity_remaining;
        setAccessories(acc);
        setStockByAccessory(stock);
      } catch {
        if (!cancelled) setAccessories([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session, saved, router]);

  const categories = useMemo(() => [...new Set((accessories ?? []).map((a) => a.category))].sort(), [accessories]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = accessories ?? [];
    return (q ? list.filter((a) => `${a.name} ${a.category}`.toLowerCase().includes(q)) : list).slice(0, 50);
  }, [accessories, query]);

  if (!session || !accessories) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  const staff = session.staff;
  const started = session.shop.started;
  const canPrice = can(staff, "set_suggested_price");
  const title = started ? t("home.receiveAccessories") : t("home.enterAccessories");

  function reset() {
    setChosen(null);
    setQuery("");
    setName("");
    setCategory("");
    setQty("");
    setUnitCost("");
    setPrice("");
    setNote("");
    setError(null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const quantity = parseAmount(qty);
    const cost = parseAmount(unitCost);
    const suggested = parseAmount(price);
    if (!quantity) return setError(t("errors.invalid_quantity"));
    if (cost == null) return setError(t("errors.cost_required"));
    if (suggested === undefined) return setError(t("errors.invalid_amount"));

    setSaving(true);
    try {
      const existing = chosen !== "new" && chosen ? chosen : null;
      const { error: rpcError } = await supabase().rpc("receive_accessory_batch", {
        p_accessory_id: existing?.id ?? null,
        p_name: existing ? null : name,
        p_category: existing ? null : category,
        p_suggested_price: canPrice ? suggested ?? null : null,
        p_quantity: quantity,
        p_unit_cost: cost,
        p_source: started ? source : null,
        p_received_at: entryDateToTimestamp(date),
        p_note: note,
      });
      if (rpcError) return setError(errorMessage(rpcError, t));
      setSaved(t("accessories.saved", { count: quantity, name: existing?.name ?? name.trim() }));
      reset();
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen>
      <AppHeader title={title} />
      {saved && (
        <div className="mb-4">
          <Alert tone="info">{saved}</Alert>
          <Link href="/stock" className="mt-2 inline-block text-sm text-primary underline">
            {t("home.stock")}
          </Link>
        </div>
      )}

      {chosen === null ? (
        <div className="flex flex-col gap-3">
          <h2 className="font-semibold">{t("accessories.choose")}</h2>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("accessories.search")}
            className={inputClass}
          />
          <ul className="flex max-h-80 flex-col gap-2 overflow-y-auto">
            {filtered.map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  onClick={() => {
                    setChosen(a);
                    setSaved(null);
                  }}
                  className="flex min-h-12 w-full items-center justify-between gap-2 rounded-xl border border-border px-4 text-start active:opacity-70"
                >
                  <span>
                    {a.name} <span className="text-sm text-muted">· {a.category}</span>
                  </span>
                  <span className="text-sm text-muted">{formatNumber(stockByAccessory[a.id] ?? 0)}</span>
                </button>
              </li>
            ))}
          </ul>
          <Button
            variant="secondary"
            onClick={() => {
              setChosen("new");
              setName(query.trim());
              setSaved(null);
            }}
          >
            {t("accessories.new")}
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4">
          {chosen === "new" ? (
            <>
              <Field label={t("accessories.name")}>
                <input required value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
              </Field>
              <Field label={t("accessories.category")} hint={t("accessories.categoryHint")}>
                <input required list="accessory-categories" value={category} onChange={(e) => setCategory(e.target.value)} className={inputClass} />
                <datalist id="accessory-categories">
                  {categories.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </Field>
            </>
          ) : (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-primary bg-surface px-4 py-3">
              <div>
                <p className="font-semibold">{chosen.name}</p>
                <p className="text-sm text-muted">
                  {chosen.category} · {t("accessories.inStock", { count: formatNumber(stockByAccessory[chosen.id] ?? 0) })}
                </p>
              </div>
              <Button variant="secondary" onClick={() => setChosen(null)} className="min-h-10 text-sm">
                {t("models.change")}
              </Button>
            </div>
          )}

          <Field label={t("accessories.quantity")}>
            <input required dir="ltr" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} className={inputClass} />
          </Field>
          <Field label={t("accessories.unitCost")} hint={t("phones.costHint")}>
            <input required dir="ltr" inputMode="numeric" value={unitCost} onChange={(e) => setUnitCost(e.target.value)} className={inputClass} />
          </Field>
          {canPrice && (
            <Field
              label={`${t("phones.suggestedPrice")} (${t("common.optional")})`}
              hint={chosen !== "new" && chosen.suggested_price != null ? t("accessories.currentPrice", { price: formatMoney(chosen.suggested_price, t) }) : undefined}
            >
              <input dir="ltr" inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value)} className={inputClass} />
            </Field>
          )}
          {started && (
            <div className="grid grid-cols-2 gap-2">
              {(["supplier", "capital"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={source === s}
                  onClick={() => setSource(s)}
                  className="min-h-12 rounded-xl border border-border px-2 aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary"
                >
                  {t(`stock.sources.${s}`)}
                </button>
              ))}
            </div>
          )}
          <Field label={t("stock.entryDate")} hint={t("stock.entryDateHint")}>
            <input type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
          </Field>
          <Field label={`${t("common.note")} (${t("common.optional")})`}>
            <input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
          </Field>

          {error && <Alert>{error}</Alert>}
          <Button type="submit" disabled={saving}>
            {saving ? t("common.saving") : t("accessories.save")}
          </Button>
        </form>
      )}
    </Screen>
  );
}

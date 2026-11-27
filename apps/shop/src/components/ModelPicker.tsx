"use client";

import { useMemo, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { modelLabel, type Model } from "@/lib/data";
import { supabase } from "@/lib/supabase";
import { errorMessage } from "@/i18n/labels";
import { Alert, Button, Field, inputClass } from "./ui";

// اختيار الموديل (الماركة + الموديل + الذاكرة) من القائمة العامة وموديلات المحل الخاصة،
// مع إضافة موديل ناقص يظهر بعلامة «خاص» (القسم 2.4).
export function ModelPicker({
  models,
  shopId,
  value,
  onChange,
  onModelAdded,
}: {
  models: Model[];
  shopId: string;
  value: string | null;
  onChange: (id: string) => void;
  onModelAdded: (m: Model) => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [brand, setBrand] = useState("");
  const [name, setName] = useState("");
  const [storage, setStorage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const selected = models.find((m) => m.id === value) ?? null;
  const brands = useMemo(() => [...new Set(models.map((m) => m.brand))].sort(), [models]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? models.filter((m) => modelLabel(m).toLowerCase().includes(q)) : models;
    return list.slice(0, 50);
  }, [models, query]);

  async function addModel(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const row = { shop_id: shopId, brand: brand.trim(), name: name.trim(), storage: storage.trim().toUpperCase() };
    if (!row.brand || !row.name || !row.storage) return;
    setBusy(true);
    try {
      const { data, error: insertError } = await supabase()
        .from("models")
        .insert(row)
        .select("id, shop_id, brand, name, storage")
        .single();
      if (insertError) {
        if ((insertError as { code?: string }).code === "23505") {
          const existing = models.find(
            (m) => m.brand === row.brand && m.name === row.name && m.storage === row.storage && m.shop_id === shopId,
          );
          if (existing) {
            onChange(existing.id);
            setAdding(false);
            return;
          }
          setError(t("errors.model_exists"));
          return;
        }
        setError(errorMessage(insertError, t));
        return;
      }
      onModelAdded(data as Model);
      onChange((data as Model).id);
      setAdding(false);
      setBrand("");
      setName("");
      setStorage("");
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  if (selected && !adding) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-primary bg-surface px-4 py-3">
        <div className="min-w-0">
          <p className="truncate font-semibold" dir="ltr">{modelLabel(selected)}</p>
          {selected.shop_id && <span className="text-xs text-muted">{t("models.private")}</span>}
        </div>
        <Button variant="secondary" onClick={() => onChange("")} className="min-h-10 shrink-0 text-sm">
          {t("models.change")}
        </Button>
      </div>
    );
  }

  if (adding) {
    return (
      <form onSubmit={addModel} className="flex flex-col gap-3 rounded-xl border border-border p-4">
        <p className="font-semibold">{t("models.addTitle")}</p>
        <Field label={t("models.brand")}>
          <input dir="ltr" list="model-brands" required value={brand} onChange={(e) => setBrand(e.target.value)} className={inputClass} />
          <datalist id="model-brands">
            {brands.map((b) => (
              <option key={b} value={b} />
            ))}
          </datalist>
        </Field>
        <Field label={t("models.name")}>
          <input dir="ltr" required value={name} onChange={(e) => setName(e.target.value)} className={inputClass} placeholder="iPhone 13" />
        </Field>
        <Field label={t("models.storage")}>
          <input dir="ltr" required value={storage} onChange={(e) => setStorage(e.target.value)} className={inputClass} placeholder="128GB" />
        </Field>
        {error && <Alert>{error}</Alert>}
        <div className="flex gap-2">
          <Button type="submit" disabled={busy} className="flex-1">
            {t("models.save")}
          </Button>
          <Button variant="secondary" onClick={() => setAdding(false)}>
            {t("common.cancel")}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t("models.search")}
        className={inputClass}
      />
      {filtered.length === 0 ? (
        <p className="text-sm text-muted">{models.length === 0 ? t("models.emptyList") : t("models.noMatch")}</p>
      ) : (
        <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto">
          {filtered.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                onClick={() => onChange(m.id)}
                className="flex min-h-12 w-full items-center justify-between gap-2 rounded-xl border border-border px-4 text-start active:opacity-70"
              >
                <span dir="ltr">{modelLabel(m)}</span>
                {m.shop_id && <span className="rounded-full bg-surface px-2 py-0.5 text-xs text-muted">{t("models.private")}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <Button variant="secondary" onClick={() => setAdding(true)}>
        {t("models.addMissing")}
      </Button>
    </div>
  );
}

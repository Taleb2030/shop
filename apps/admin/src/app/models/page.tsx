"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AdminShell } from "@/components/AdminShell";
import { Alert, Card, Dialog, Field, Loading, buttonClass, inputClass } from "@/components/ui";
import { errorKey, rpc } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import { errorText, t } from "@/i18n/t";

// الموديلات (القسم 2.4، 2.17): القائمة العامة (إضافة، وتعديل، وإخفاء)، و«أضافتها المحلات» مع عدد المحلات
// وزر «انقل إلى القائمة العامة». نسخ المحلات تبقى كما هي ولا تُدمج.

interface GlobalModel {
  id: string;
  brand: string;
  name: string;
  storage: string;
  is_active: boolean;
}
interface ShopModel {
  brand: string;
  name: string;
  storage: string;
  shops: number;
  in_global: boolean;
}

const label = (m: { brand: string; name: string; storage: string }) => `${m.brand} ${m.name} ${m.storage}`;

export default function ModelsPage() {
  const [tab, setTab] = useState<"global" | "shops">("global");
  const [global, setGlobal] = useState<GlobalModel[] | null>(null);
  const [shopModels, setShopModels] = useState<ShopModel[] | null>(null);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<GlobalModel | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      supabase().from("models").select("id, brand, name, storage, is_active").is("shop_id", null).order("brand").order("name").order("storage"),
      rpc<ShopModel[]>("admin_shop_models"),
    ])
      .then(([g, s]) => {
        if (cancelled) return;
        if (g.error) throw new Error(g.error.message);
        setGlobal((g.data ?? []) as GlobalModel[]);
        setShopModels(s ?? []);
      })
      .catch((err) => !cancelled && setError(errorText(errorKey(err))));
    return () => {
      cancelled = true;
    };
  }, [version]);

  const refresh = useCallback((message?: string) => {
    setEditing(null);
    if (message) setNotice(message);
    setVersion((v) => v + 1);
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (err) {
      setError(errorText(errorKey(err)));
    } finally {
      setBusy(false);
    }
  }

  const q = query.trim().toLowerCase();
  const filteredGlobal = useMemo(() => (global ?? []).filter((m) => !q || label(m).toLowerCase().includes(q)), [global, q]);
  const filteredShop = useMemo(() => (shopModels ?? []).filter((m) => !q || label(m).toLowerCase().includes(q)), [shopModels, q]);

  return (
    <AdminShell
      title={t("models.title")}
      action={
        <button type="button" onClick={() => setEditing("new")} className={buttonClass.primary}>
          {t("models.add")}
        </button>
      }
    >
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div role="tablist" className="flex gap-1">
          {(["global", "shops"] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className="min-h-9 rounded-full border border-border px-4 text-sm aria-selected:border-foreground aria-selected:bg-foreground aria-selected:text-background"
            >
              {k === "global" ? t("models.global", { count: global?.length ?? 0 }) : t("models.fromShops", { count: shopModels?.length ?? 0 })}
            </button>
          ))}
        </div>
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("models.search")} className={`${inputClass} sm:max-w-xs`} />
      </div>
      {error && <Alert>{error}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}
      {!global || !shopModels ? (
        !error && <Loading />
      ) : tab === "global" ? (
        <Card title={t("models.globalTitle")}>
          <p className="-mt-2 mb-3 text-xs text-muted">{t("models.globalHint")}</p>
          <ul className="flex flex-col divide-y divide-border text-sm">
            {filteredGlobal.map((m) => (
              <li key={m.id} className={`flex items-center justify-between gap-3 py-2 ${m.is_active ? "" : "text-muted"}`}>
                <span dir="ltr" className={m.is_active ? "" : "line-through"}>
                  {label(m)}
                </span>
                <span className="flex shrink-0 gap-2">
                  <button type="button" onClick={() => setEditing(m)} className={buttonClass.small}>
                    {t("common.edit")}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await rpc("admin_set_model_active", { p_id: m.id, p_active: !m.is_active });
                        refresh();
                      })
                    }
                    className={buttonClass.small}
                  >
                    {m.is_active ? t("models.hide") : t("models.show")}
                  </button>
                </span>
              </li>
            ))}
            {filteredGlobal.length === 0 && <li className="py-2 text-muted">{t("models.none")}</li>}
          </ul>
        </Card>
      ) : (
        <Card title={t("models.fromShopsTitle")}>
          <p className="-mt-2 mb-3 text-xs text-muted">{t("models.fromShopsHint")}</p>
          <ul className="flex flex-col divide-y divide-border text-sm">
            {filteredShop.map((m) => (
              <li key={label(m)} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span dir="ltr" className="block">{label(m)}</span>
                  <span className="block text-xs text-muted">{t("models.shopsCount", { count: m.shops })}</span>
                </span>
                {m.in_global ? (
                  <span className="shrink-0 text-xs text-success">{t("models.inGlobal")}</span>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await rpc("admin_promote_model", { p_brand: m.brand, p_name: m.name, p_storage: m.storage });
                        refresh(t("models.promoted", { model: label(m) }));
                      })
                    }
                    className={`${buttonClass.small} shrink-0`}
                  >
                    {t("models.promote")}
                  </button>
                )}
              </li>
            ))}
            {filteredShop.length === 0 && <li className="py-2 text-muted">{t("models.none")}</li>}
          </ul>
        </Card>
      )}

      {editing && <ModelDialog model={editing === "new" ? null : editing} onClose={() => setEditing(null)} onDone={() => refresh(t("common.saved"))} />}
    </AdminShell>
  );
}

function ModelDialog({ model, onClose, onDone }: { model: GlobalModel | null; onClose: () => void; onDone: () => void }) {
  const [brand, setBrand] = useState(model?.brand ?? "");
  const [name, setName] = useState(model?.name ?? "");
  const [storage, setStorage] = useState(model?.storage ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await rpc("admin_save_model", { p_id: model?.id ?? null, p_brand: brand, p_name: name, p_storage: storage });
      onDone();
    } catch (err) {
      setError(errorText(errorKey(err)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={model ? t("models.editTitle") : t("models.add")} onClose={onClose}>
      <form onSubmit={save} className="flex flex-col gap-3">
        {model && <p className="text-xs text-muted">{t("models.editHint")}</p>}
        <Field label={t("models.brand")}>
          <input required dir="ltr" value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Apple" className={inputClass} />
        </Field>
        <Field label={t("models.name")}>
          <input required dir="ltr" value={name} onChange={(e) => setName(e.target.value)} placeholder="iPhone 13" className={inputClass} />
        </Field>
        <Field label={t("models.storage")}>
          <input required dir="ltr" value={storage} onChange={(e) => setStorage(e.target.value)} placeholder="128GB" className={inputClass} />
        </Field>
        {error && <Alert>{error}</Alert>}
        <button type="submit" disabled={busy} className={buttonClass.primary}>
          {busy ? t("common.saving") : t("common.save")}
        </button>
      </form>
    </Dialog>
  );
}

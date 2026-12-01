"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { Sheet } from "@/components/Sheet";
import { Alert, Button, Field, Loading, Screen, inputClass } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import { loadModels, modelLabel, type Model } from "@/lib/data";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/useSession";

// الموديلات الخاصة بالمحل (القسم 2.4، 11.12): تصحيح الاسم يتغير في كل مكان (البضاعة والمبيعات القديمة)،
// والإخفاء يمنعه من قائمة الإدخال الجديد فقط، والهواتف الموجودة تبقى وتُباع عادياً.

async function updateModel(id: string, values: Partial<Pick<Model, "brand" | "name" | "storage" | "is_active">>) {
  const { data, error } = await supabase().from("models").update(values).eq("id", id).select("id");
  if (error) {
    if ((error as { code?: string }).code === "23505") throw new Error("model_exists");
    throw error;
  }
  if (!data?.length) throw new Error("forbidden");
}

export default function PrivateModelsPage() {
  const router = useRouter();
  const { t } = useI18n();
  const { session } = useSession("app");
  const [models, setModels] = useState<Model[] | null>(null);
  const [editing, setEditing] = useState<Model | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (session && !can(session.staff, "manage_settings")) router.replace("/settings");
  }, [session, router]);

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    loadModels()
      .then((m) => !cancelled && setModels(m.filter((x) => x.shop_id)))
      .catch((err) => !cancelled && setError(errorMessage(err, t)));
    return () => {
      cancelled = true;
    };
  }, [session, version, t]);

  if (!session || (!models && !error)) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  async function toggle(m: Model) {
    setBusy(true);
    setError(null);
    try {
      await updateModel(m.id, { is_active: !m.is_active });
      setVersion((v) => v + 1);
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <AppHeader title={t("settings.models.title")} back="/settings" />
      <p className="-mt-3 mb-4 text-sm text-muted">{t("settings.models.explain")}</p>
      {error && <Alert>{error}</Alert>}
      {models && models.length === 0 && <p className="text-muted">{t("settings.models.none")}</p>}
      <ul className="flex flex-col gap-2">
        {models?.map((m) => (
          <li key={m.id} className={`flex items-center gap-2 rounded-xl border border-border px-4 py-3 ${m.is_active ? "" : "bg-surface"}`}>
            <div className="min-w-0 flex-1">
              <p className={`font-semibold ${m.is_active ? "" : "text-muted line-through"}`} dir="ltr">
                {modelLabel(m)}
              </p>
              {!m.is_active && <p className="text-xs text-muted">{t("settings.models.hiddenHint")}</p>}
            </div>
            <button type="button" onClick={() => setEditing(m)} disabled={busy} className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-sm">
              {t("common.edit")}
            </button>
            <button type="button" onClick={() => void toggle(m)} disabled={busy} className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-sm">
              {m.is_active ? t("settings.hide") : t("settings.show")}
            </button>
          </li>
        ))}
      </ul>

      {editing && (
        <EditModelSheet
          model={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setVersion((v) => v + 1);
          }}
        />
      )}
    </Screen>
  );
}

function EditModelSheet({ model, onClose, onSaved }: { model: Model; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [brand, setBrand] = useState(model.brand);
  const [name, setName] = useState(model.name);
  const [storage, setStorage] = useState(model.storage);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const row = { brand: brand.trim(), name: name.trim(), storage: storage.trim().toUpperCase() };
    if (!row.brand || !row.name || !row.storage) return setError(t("errors.model_fields_required"));
    setBusy(true);
    setError(null);
    try {
      await updateModel(model.id, row);
      onSaved();
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={t("settings.models.edit")} onClose={onClose}>
      <form onSubmit={save} className="flex flex-col gap-4">
        <p className="text-sm text-muted">{t("settings.models.editHint")}</p>
        <Field label={t("models.brand")}>
          <input dir="ltr" value={brand} onChange={(e) => setBrand(e.target.value)} className={inputClass} />
        </Field>
        <Field label={t("models.name")}>
          <input dir="ltr" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
        </Field>
        <Field label={t("models.storage")}>
          <input dir="ltr" value={storage} onChange={(e) => setStorage(e.target.value)} className={inputClass} />
        </Field>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" disabled={busy}>
          {busy ? t("common.saving") : t("common.save")}
        </Button>
      </form>
    </Sheet>
  );
}

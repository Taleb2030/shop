"use client";

import { useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage, labelOf } from "@/i18n/labels";
import { supabase } from "@/lib/supabase";
import { Sheet } from "./Sheet";
import { Alert, Button, Field, inputClass } from "./ui";

// قائمة إعدادات قابلة للتعديل: طرق الدفع وتصنيفات المصروفات (القسم 2.8، 2.13، 11.12).
// الإخفاء، وإعادة التسمية، والإضافة، والترتيب. الكتابة مباشرة في الجدول (RLS للمالك).

export interface ListItem {
  id: string;
  code: string | null;
  name: string | null;
  is_enabled: boolean;
  sort_order: number;
  kind?: string;
}

type Group = "paymentMethods" | "expenseCategories";
type Table = "payment_methods" | "expense_categories";

async function update(table: Table, id: string, values: Record<string, unknown>) {
  const { data, error } = await supabase().from(table).update(values).eq("id", id).select("id");
  if (error) throw error;
  if (!data?.length) throw new Error("forbidden");
}

export function SettingsList({
  shopId,
  table,
  group,
  items,
  locked,
  badge,
  hideWarning,
  addKinds,
  onChanged,
}: {
  shopId: string;
  table: Table;
  group: Group;
  items: ListItem[];
  /** عنصر لا يُخفى (مع سببه) */
  locked?: (item: ListItem) => string | null;
  badge?: (item: ListItem) => string | null;
  /** تحذير قبل الإخفاء (مثل رصيد ليس صفراً) */
  hideWarning?: (item: ListItem) => string | null;
  /** أنواع العنصر الجديد (طرق الدفع: نقد أو تطبيق) */
  addKinds?: { value: string; label: string }[];
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const [renaming, setRenaming] = useState<ListItem | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirmHide, setConfirmHide] = useState<{ item: ListItem; warning: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const sorted = [...items].sort((a, b) => a.sort_order - b.sort_order);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      onChanged();
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  function toggle(item: ListItem) {
    if (item.is_enabled) {
      const warning = hideWarning?.(item);
      if (warning) return setConfirmHide({ item, warning });
    }
    void run(() => update(table, item.id, { is_enabled: !item.is_enabled }));
  }

  function move(index: number, delta: -1 | 1) {
    const a = sorted[index];
    const b = sorted[index + delta];
    if (!a || !b) return;
    // ترتيب فريد: الترقيم من جديد إن تساوى الرقمان
    const orderA = a.sort_order === b.sort_order ? index + 1 : a.sort_order;
    const orderB = a.sort_order === b.sort_order ? index + 1 + delta : b.sort_order;
    void run(async () => {
      await update(table, a.id, { sort_order: orderB });
      await update(table, b.id, { sort_order: orderA });
    });
  }

  return (
    <div className="flex flex-col gap-3">
      {error && <Alert>{error}</Alert>}
      <ul className="flex flex-col gap-2">
        {sorted.map((item, i) => {
          const lockReason = locked?.(item) ?? null;
          const extra = badge?.(item) ?? null;
          return (
            <li key={item.id} className={`rounded-xl border border-border px-3 py-2 ${item.is_enabled ? "" : "bg-surface"}`}>
              <div className="flex items-center gap-2">
                <div className="flex flex-col">
                  <button type="button" aria-label={t("settings.moveUp")} disabled={busy || i === 0} onClick={() => move(i, -1)} className="h-7 w-8 text-muted disabled:opacity-30">
                    ▲
                  </button>
                  <button
                    type="button"
                    aria-label={t("settings.moveDown")}
                    disabled={busy || i === sorted.length - 1}
                    onClick={() => move(i, 1)}
                    className="h-7 w-8 text-muted disabled:opacity-30"
                  >
                    ▼
                  </button>
                </div>
                <div className="min-w-0 flex-1">
                  <p className={`font-semibold ${item.is_enabled ? "" : "text-muted line-through"}`}>{labelOf(item, t, group)}</p>
                  <p className="text-xs text-muted">
                    {[item.is_enabled ? null : t("settings.hidden"), extra, lockReason].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <button type="button" onClick={() => setRenaming(item)} disabled={busy} className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-sm">
                  {t("settings.rename")}
                </button>
                {!lockReason && (
                  <button type="button" onClick={() => toggle(item)} disabled={busy} className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-sm">
                    {item.is_enabled ? t("settings.hide") : t("settings.show")}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <Button variant="secondary" onClick={() => setAdding(true)}>
        {t("settings.add")}
      </Button>

      {renaming && (
        <RenameSheet
          item={renaming}
          group={group}
          onClose={() => setRenaming(null)}
          onSave={(name) =>
            run(async () => {
              await update(table, renaming.id, { name });
              setRenaming(null);
            })
          }
        />
      )}
      {adding && (
        <AddSheet
          kinds={addKinds}
          onClose={() => setAdding(false)}
          onSave={(name, kind) =>
            run(async () => {
              const row: Record<string, unknown> = {
                shop_id: shopId,
                name,
                sort_order: Math.max(0, ...items.map((x) => x.sort_order)) + 1,
              };
              if (kind) row.kind = kind;
              const { error: insertError } = await supabase().from(table).insert(row);
              if (insertError) throw insertError;
              setAdding(false);
            })
          }
        />
      )}
      {confirmHide && (
        <Sheet title={t("settings.hideTitle", { name: labelOf(confirmHide.item, t, group) })} onClose={() => setConfirmHide(null)}>
          <p className="mb-4">{confirmHide.warning}</p>
          <div className="grid grid-cols-2 gap-2">
            <Button
              onClick={() => {
                const item = confirmHide.item;
                setConfirmHide(null);
                void run(() => update(table, item.id, { is_enabled: false }));
              }}
            >
              {t("settings.hide")}
            </Button>
            <Button variant="secondary" onClick={() => setConfirmHide(null)}>
              {t("common.cancel")}
            </Button>
          </div>
        </Sheet>
      )}
    </div>
  );
}

function RenameSheet({ item, group, onClose, onSave }: { item: ListItem; group: Group; onClose: () => void; onSave: (name: string | null) => void }) {
  const { t } = useI18n();
  const [name, setName] = useState(item.name ?? "");
  return (
    <Sheet title={t("settings.rename")} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave(name.trim() || null);
        }}
        className="flex flex-col gap-4"
      >
        <Field
          label={t("settings.name")}
          hint={item.code ? t("settings.defaultNameHint", { name: t(`${group}.${item.code}`) }) : undefined}
        >
          <input
            value={name}
            maxLength={40}
            required={!item.code}
            placeholder={item.code ? t(`${group}.${item.code}`) : undefined}
            onChange={(e) => setName(e.target.value)}
            className={inputClass}
          />
        </Field>
        <Button type="submit">{t("common.save")}</Button>
      </form>
    </Sheet>
  );
}

function AddSheet({
  kinds,
  onClose,
  onSave,
}: {
  kinds?: { value: string; label: string }[];
  onClose: () => void;
  onSave: (name: string, kind: string | null) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [kind, setKind] = useState(kinds?.[0]?.value ?? "");
  return (
    <Sheet title={t("settings.add")} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onSave(name.trim(), kinds ? kind : null);
        }}
        className="flex flex-col gap-4"
      >
        <Field label={t("settings.name")}>
          <input required value={name} maxLength={40} onChange={(e) => setName(e.target.value)} className={inputClass} />
        </Field>
        {kinds && (
          <div role="radiogroup" aria-label={t("settings.methods.kind")} className="grid grid-cols-2 gap-2">
            {kinds.map((k) => (
              <button
                key={k.value}
                type="button"
                role="radio"
                aria-checked={kind === k.value}
                onClick={() => setKind(k.value)}
                className="min-h-12 rounded-xl border border-border px-3 aria-checked:border-primary aria-checked:bg-surface aria-checked:font-semibold"
              >
                {k.label}
              </button>
            ))}
          </div>
        )}
        <Button type="submit">{t("settings.add")}</Button>
      </form>
    </Sheet>
  );
}

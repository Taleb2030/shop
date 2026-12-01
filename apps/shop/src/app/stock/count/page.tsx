"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { can, isValidImei } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { ImeiScanner } from "@/components/ImeiScanner";
import { Alert, Button, Field, Loading, Screen, inputClass } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import { loadCountSheet, type CountSheet } from "@/lib/data";
import { formatMoney, formatNumber, parseAmount } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/useSession";

// الجرد (القسم 2.15 و11.11): المالك والبائع، باسم من قام به.
// الجرد كامل لنطاقه (ما حدده المالك): كل هاتف «في المخزون» يُمسح، وكل إكسسوار يُعدّ.
// الهاتف الذي لم يُمسح يصير «مفقود» بخسارة تكلفته، ونقص الإكسسوار يُخصم من أقدم دفعة.
// الزيادة لا تغيّر شيئاً: تُدخل بالطريقة العادية.
// العدّ يُحفظ في الجهاز أثناء الجرد، فلا يضيع إن أُغلقت الصفحة.

interface Draft {
  scanned: string[];
  counts: Record<string, string>;
  note: string;
}

interface CountResult {
  phones_missing: number;
  accessories_short: number;
  extra_imeis: string[];
  accessory_extras: { accessory_id: string; name: string; quantity: number }[];
  loss: number | null;
  loss_without_cost: number;
}

const draftKey = (shopId: string) => `stock-count-draft:${shopId}`;

function readDraft(shopId: string): Draft {
  try {
    const raw = localStorage.getItem(draftKey(shopId));
    if (raw) {
      const d = JSON.parse(raw) as Draft;
      return { scanned: Array.isArray(d.scanned) ? d.scanned : [], counts: d.counts ?? {}, note: d.note ?? "" };
    }
  } catch {
    // لا مسودة
  }
  return { scanned: [], counts: {}, note: "" };
}

function writeDraft(shopId: string, draft: Draft | null) {
  try {
    if (draft) localStorage.setItem(draftKey(shopId), JSON.stringify(draft));
    else localStorage.removeItem(draftKey(shopId));
  } catch {
    // التخزين غير متاح: يبقى العدّ في الصفحة فقط
  }
}

export default function StockCountPage() {
  const router = useRouter();
  const { t } = useI18n();
  const { session } = useSession("app");
  const [sheet, setSheet] = useState<CountSheet | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [manual, setManual] = useState("");
  const [flash, setFlash] = useState<{ tone: "ok" | "extra" | "dup"; text: string } | null>(null);
  const [step, setStep] = useState<"count" | "review" | "done">("count");
  const [result, setResult] = useState<CountResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [clientId] = useState(() => crypto.randomUUID());
  const [version, setVersion] = useState(0);
  const [editScope, setEditScope] = useState(false);

  useEffect(() => {
    if (session && (!session.shop.started || !can(session.staff, "stock_count"))) router.replace("/");
  }, [session, router]);

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    loadCountSheet()
      .then((s) => {
        if (cancelled) return;
        setSheet(s);
        setDraft((d) => d ?? readDraft(session.shop.id));
      })
      .catch((err) => !cancelled && setError(errorMessage(err, t)));
    return () => {
      cancelled = true;
    };
  }, [session, version, t]);

  const update = useCallback(
    (fn: (d: Draft) => Draft) => {
      setDraft((d) => {
        const next = fn(d ?? { scanned: [], counts: {}, note: "" });
        if (session) writeDraft(session.shop.id, next);
        return next;
      });
    },
    [session],
  );

  const byImei = useMemo(() => {
    const map = new Map<string, CountSheet["phones"][number]>();
    for (const p of sheet?.phones ?? []) {
      map.set(p.imei, p);
      if (p.imei2) map.set(p.imei2, p);
    }
    return map;
  }, [sheet]);

  const addImei = useCallback(
    (imei: string) => {
      if (!draft) return;
      const phone = byImei.get(imei);
      const already = draft.scanned.includes(imei) || (phone && draft.scanned.some((s) => byImei.get(s)?.id === phone.id));
      if (already) {
        setFlash({ tone: "dup", text: t("count.alreadyScanned", { imei }) });
        return;
      }
      update((d) => ({ ...d, scanned: [...d.scanned, imei] }));
      setFlash(phone ? { tone: "ok", text: `${phone.label} ✓` } : { tone: "extra", text: t("count.notInApp", { imei }) });
    },
    [draft, byImei, update, t],
  );

  if (!session || !sheet || !draft) {
    return (
      <Screen>
        {error ? <Alert>{error}</Alert> : <Loading label={t("common.loading")} />}
      </Screen>
    );
  }

  const isOwner = can(session.staff, "manage_settings");
  const seenIds = new Set(draft.scanned.map((s) => byImei.get(s)?.id).filter(Boolean));
  const missingPhones = sheet.phones.filter((p) => !seenIds.has(p.id));
  const extraImeis = draft.scanned.filter((s) => !byImei.has(s));
  const accRows = sheet.accessories.map((a) => {
    const raw = draft.counts[a.id] ?? "";
    const v = parseAmount(raw);
    return { ...a, raw, counted: typeof v === "number" ? v : null, invalid: v === undefined };
  });
  const uncounted = accRows.filter((a) => a.counted == null).length;
  const categories = [...new Set(sheet.accessories.map((a) => a.category))];
  const nothingInScope = !sheet.count_phones && sheet.accessories.length === 0;

  async function confirm() {
    if (!sheet || !draft) return;
    setBusy(true);
    setError(null);
    try {
      const { data, error: rpcError } = await supabase().rpc("stock_count", {
        p_client_id: clientId,
        p_scanned: draft.scanned,
        p_phone_ids: sheet.phones.map((p) => p.id),
        p_accessories: accRows.map((a) => ({ accessory_id: a.id, expected: a.expected, counted: a.counted })),
        p_note: draft.note || null,
      });
      if (rpcError) {
        setError(errorMessage(rpcError, t));
        // المخزون تغيّر أثناء الجرد: نحدّث الورقة ونبقي العدّ، ثم يراجع المستخدم
        if (rpcError.message?.startsWith("stock_changed")) {
          setStep("count");
          setVersion((v) => v + 1);
        }
        return;
      }
      setResult(data as CountResult);
      setStep("done");
      writeDraft(session!.shop.id, null);
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  // ---------- بعد التأكيد ----------
  if (step === "done" && result) {
    const canReceive = can(session.staff, "receive_stock");
    return (
      <Screen>
        <AppHeader title={t("count.title")} back="/stock" />
        <div className="flex flex-col gap-3">
          <Alert tone="info">{t("count.saved")}</Alert>
          <div className="rounded-xl border border-border p-4 text-sm">
            <Row label={t("count.missingPhones")} value={formatNumber(result.phones_missing)} danger={result.phones_missing > 0} />
            <Row label={t("count.shortPieces")} value={formatNumber(result.accessories_short)} danger={result.accessories_short > 0} />
            {result.loss != null && <Row label={t("count.loss")} value={formatMoney(result.loss, t)} danger={result.loss > 0} />}
            {result.loss_without_cost > 0 && <p className="mt-1 text-warning">{t("count.lossWithoutCost", { count: result.loss_without_cost })}</p>}
          </div>
          {(result.extra_imeis.length > 0 || result.accessory_extras.length > 0) && (
            <div className="rounded-xl border border-border p-4 text-sm">
              <p className="mb-2 font-semibold">{t("count.extrasTitle")}</p>
              {result.extra_imeis.map((imei) => (
                <p key={imei} className="font-mono" dir="ltr">{imei}</p>
              ))}
              {result.accessory_extras.map((e) => (
                <p key={e.accessory_id}>{t("count.extraPieces", { name: e.name, count: formatNumber(e.quantity) })}</p>
              ))}
              <p className="mt-2 text-muted">{canReceive ? t("count.extrasHint") : t("count.extrasAskOwner")}</p>
              {canReceive && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {result.extra_imeis.length > 0 && (
                    <Link href="/stock/phones/new" className="rounded-lg border border-border px-3 py-1.5">{t("home.receivePhones")}</Link>
                  )}
                  {result.accessory_extras.length > 0 && (
                    <Link href="/stock/accessories/new" className="rounded-lg border border-border px-3 py-1.5">{t("home.receiveAccessories")}</Link>
                  )}
                </div>
              )}
            </div>
          )}
          <Link href="/stock" className="flex min-h-12 items-center justify-center rounded-xl bg-primary font-semibold text-on-primary">
            {t("home.stock")}
          </Link>
        </div>
      </Screen>
    );
  }

  // ---------- المراجعة ----------
  if (step === "review") {
    const diffs = accRows.filter((a) => a.counted !== a.expected);
    return (
      <Screen>
        <AppHeader title={t("count.review")} back="/stock" />
        <div className="flex flex-col gap-4">
          {sheet.count_phones && (
            <section className="rounded-xl border border-border p-4 text-sm">
              <p className="font-semibold">{t("count.phonesSummary", { found: formatNumber(sheet.phones.length - missingPhones.length), total: formatNumber(sheet.phones.length) })}</p>
              {missingPhones.length > 0 && (
                <>
                  <p className="mt-2 text-danger">{t("count.willBeLost", { count: missingPhones.length })}</p>
                  <ul className="mt-1 flex flex-col gap-1">
                    {missingPhones.map((p) => (
                      <li key={p.id}>
                        <span dir="ltr">{p.label}</span> · <span className="font-mono" dir="ltr">{p.imei}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {extraImeis.length > 0 && <p className="mt-2 text-muted">{t("count.extraPhones", { count: extraImeis.length })}</p>}
            </section>
          )}
          {sheet.accessories.length > 0 && (
            <section className="rounded-xl border border-border p-4 text-sm">
              <p className="font-semibold">{t("count.accessoriesSummary")}</p>
              {diffs.length === 0 && <p className="mt-1 text-primary">{t("count.allMatch")}</p>}
              <ul className="mt-1 flex flex-col gap-1">
                {diffs.map((a) => (
                  <li key={a.id} className="flex justify-between gap-2">
                    <span>{a.name}</span>
                    <span className={a.counted! < a.expected ? "text-danger" : "text-muted"}>
                      {t("count.expectedCounted", { expected: formatNumber(a.expected), counted: formatNumber(a.counted!) })}
                      {" · "}
                      {a.counted! < a.expected
                        ? t("count.short", { count: formatNumber(a.expected - a.counted!) })
                        : t("count.extra", { count: formatNumber(a.counted! - a.expected) })}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <p className="text-sm text-muted">{t("count.confirmHint")}</p>
          {error && <Alert>{error}</Alert>}
          <Button onClick={() => void confirm()} disabled={busy}>
            {busy ? t("common.saving") : t("count.confirm")}
          </Button>
          <Button variant="secondary" onClick={() => setStep("count")}>
            {t("count.backToCount")}
          </Button>
        </div>
      </Screen>
    );
  }

  // ---------- العدّ ----------
  return (
    <Screen>
      <AppHeader title={t("count.title")} back="/stock" />
      <p className="-mt-3 mb-4 text-sm text-muted">{t("count.hint")}</p>

      {isOwner && (
        <ScopeEditor
          sheet={sheet}
          open={editScope}
          onToggle={() => setEditScope((v) => !v)}
          onSaved={() => {
            setEditScope(false);
            setVersion((v) => v + 1);
          }}
        />
      )}

      {error && (
        <div className="mb-3">
          <Alert>{error}</Alert>
        </div>
      )}

      {nothingInScope && <Alert tone="info">{t("count.nothingInScope")}</Alert>}

      {sheet.count_phones && (
        <section className="mb-6 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">{t("stock.tabs.phones")}</h2>
            <span className="rounded-full bg-surface px-3 py-1 text-sm font-semibold">
              {formatNumber(sheet.phones.length - missingPhones.length)} / {formatNumber(sheet.phones.length)}
            </span>
          </div>
          <ImeiScanner onDetect={addImei} />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const v = manual.trim();
              if (!isValidImei(v)) return setFlash({ tone: "dup", text: t("errors.invalid_imei", { value: v }) });
              addImei(v);
              setManual("");
            }}
            className="flex gap-2"
          >
            <input
              dir="ltr"
              inputMode="numeric"
              maxLength={15}
              value={manual}
              onChange={(e) => setManual(e.target.value.replace(/\D/g, ""))}
              placeholder={t("count.manualImei")}
              className={`${inputClass} font-mono`}
            />
            <Button type="submit" variant="secondary">{t("count.add")}</Button>
          </form>
          {flash && (
            <p
              role="status"
              className={`rounded-xl px-4 py-2 text-sm ${
                flash.tone === "ok" ? "bg-info-bg text-info" : flash.tone === "extra" ? "bg-warning-bg text-warning" : "bg-danger-bg text-danger"
              }`}
            >
              {flash.text}
            </p>
          )}
          {draft.scanned.length > 0 && (
            <details className="rounded-xl border border-border px-4 py-2 text-sm">
              <summary className="cursor-pointer py-1">{t("count.scannedList", { count: draft.scanned.length })}</summary>
              <ul className="flex flex-col gap-1 py-2">
                {[...draft.scanned].reverse().map((s) => (
                  <li key={s} className="flex items-center justify-between gap-2">
                    <span>
                      <span className="font-mono" dir="ltr">{s}</span>
                      <span className="ms-2 text-muted">{byImei.get(s)?.label ?? t("count.extraTag")}</span>
                    </span>
                    <button type="button" onClick={() => update((d) => ({ ...d, scanned: d.scanned.filter((x) => x !== s) }))} className="text-danger underline">
                      {t("common.remove")}
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      {sheet.accessories.length > 0 && (
        <section className="mb-6 flex flex-col gap-3">
          <h2 className="font-semibold">{t("stock.tabs.accessories")}</h2>
          {categories.map((cat) => (
            <div key={cat} className="rounded-xl border border-border p-3">
              <p className="mb-2 text-sm text-muted">{cat}</p>
              <ul className="flex flex-col gap-2">
                {accRows
                  .filter((a) => a.category === cat)
                  .map((a) => (
                    <li key={a.id} className="flex items-center justify-between gap-3">
                      <span className="min-w-0 flex-1">{a.name}</span>
                      <input
                        dir="ltr"
                        inputMode="numeric"
                        aria-label={a.name}
                        placeholder={t("count.countedPlaceholder")}
                        value={a.raw}
                        onChange={(e) => update((d) => ({ ...d, counts: { ...d.counts, [a.id]: e.target.value } }))}
                        className={`${inputClass} w-28 shrink-0 ${a.invalid ? "border-danger" : ""}`}
                      />
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </section>
      )}

      {!nothingInScope && (
        <div className="flex flex-col gap-3">
          <Field label={`${t("common.note")} (${t("common.optional")})`}>
            <input value={draft.note} onChange={(e) => update((d) => ({ ...d, note: e.target.value }))} className={inputClass} />
          </Field>
          <Button
            onClick={() => {
              if (accRows.some((a) => a.invalid)) return setError(t("errors.invalid_quantity"));
              if (uncounted > 0) return setError(t("count.countAll", { count: uncounted }));
              setError(null);
              setStep("review");
            }}
          >
            {t("count.next")}
          </Button>
          {(draft.scanned.length > 0 || Object.keys(draft.counts).length > 0) && (
            <Button
              variant="ghost"
              onClick={() => {
                update(() => ({ scanned: [], counts: {}, note: "" }));
                setFlash(null);
              }}
            >
              {t("count.restart")}
            </Button>
          )}
        </div>
      )}
    </Screen>
  );
}

function Row({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return (
    <div className="flex items-center justify-between py-1">
      <span className="text-muted">{label}</span>
      <span className={`font-semibold ${danger ? "text-danger" : ""}`}>{value}</span>
    </div>
  );
}

// نطاق الجرد (المالك، 11.11): الهواتف نعم/لا، وكل صنف إكسسوارات نعم/لا. يُنقل إلى الإعدادات في المرحلة 9.
function ScopeEditor({ sheet, open, onToggle, onSaved }: { sheet: CountSheet; open: boolean; onToggle: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [phones, setPhones] = useState(sheet.count_phones);
  const [skip, setSkip] = useState<string[]>(sheet.skip_categories);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const included = [sheet.count_phones ? t("stock.tabs.phones") : null, ...sheet.categories.filter((c) => !sheet.skip_categories.includes(c))].filter(Boolean);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const { error: rpcError } = await supabase().rpc("set_count_scope", { p_phones: phones, p_skip_categories: skip });
      if (rpcError) return setError(errorMessage(rpcError, t));
      onSaved();
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mb-4 rounded-xl border border-border p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0">
          <span className="font-semibold">{t("count.scope")}: </span>
          <span className="text-muted">{included.length ? included.join("، ") : t("count.scopeEmpty")}</span>
        </span>
        <button type="button" onClick={onToggle} className="shrink-0 rounded-lg border border-border px-3 py-1.5">
          {open ? t("common.close") : t("common.edit")}
        </button>
      </div>
      {open && (
        <div className="mt-3 flex flex-col gap-2">
          <p className="text-muted">{t("count.scopeHint")}</p>
          <label className="flex min-h-11 items-center gap-3">
            <input type="checkbox" checked={phones} onChange={(e) => setPhones(e.target.checked)} className="size-5" />
            {t("stock.tabs.phones")}
          </label>
          {sheet.categories.map((c) => (
            <label key={c} className="flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                checked={!skip.includes(c)}
                onChange={(e) => setSkip((s) => (e.target.checked ? s.filter((x) => x !== c) : [...s, c]))}
                className="size-5"
              />
              {c}
            </label>
          ))}
          {error && <Alert>{error}</Alert>}
          <Button onClick={() => void save()} disabled={busy}>
            {busy ? t("common.saving") : t("common.save")}
          </Button>
        </div>
      )}
    </section>
  );
}

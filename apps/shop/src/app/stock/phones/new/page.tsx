"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { can, isValidImei } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { ImeiScanner } from "@/components/ImeiScanner";
import { ModelPicker } from "@/components/ModelPicker";
import { Alert, Button, Field, Loading, Screen, inputClass } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import { imeiInStock, loadModels, loadPaymentMethods, modelLabel, type Model, type PaymentMethod } from "@/lib/data";
import { EMPTY_EXTRA_COST, ExtraCostFields, extraCostError, saveExtraCost, type ExtraCost } from "@/components/ExtraCostFields";
import { useRouter } from "next/navigation";
import { entryDateToTimestamp, formatMoney, parseAmount, todayIso } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/useSession";

// إدخال الهواتف (القسم 2.5): الموديل والحالة والتكلفة والسعر مرة واحدة للمجموعة،
// ثم تُمسح الهواتف واحداً تلو الآخر (كاميرا أو يدوياً). في وضع الإعداد: «بضاعة افتتاحية»؛
// بعد البدء: «مورد» أو «دعم / رأس مال» (القسم 11.5).

interface Item {
  imei: string;
  imei2: string | null;
  color: string;
}

type Target = "new" | { imei2For: number };

export default function NewPhonesPage() {
  const { t } = useI18n();
  const { session } = useSession("app");

  const [models, setModels] = useState<Model[] | null>(null);
  const [step, setStep] = useState<"batch" | "imeis" | "done">("batch");
  const [modelId, setModelId] = useState<string | null>(null);
  const [condition, setCondition] = useState<"new" | "used">("new");
  const [conditionNote, setConditionNote] = useState("");
  const [cost, setCost] = useState("");
  const [price, setPrice] = useState("");
  const [source, setSource] = useState<"supplier" | "capital">("supplier");
  const [date, setDate] = useState(todayIso());

  const [items, setItems] = useState<Item[]>([]);
  const [color, setColor] = useState("");
  const [manual, setManual] = useState("");
  const [target, setTarget] = useState<Target>("new");
  const [message, setMessage] = useState<{ tone: "danger" | "info"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedCount, setSavedCount] = useState(0);
  const [extra, setExtra] = useState<ExtraCost>(EMPTY_EXTRA_COST);
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const router = useRouter();

  useEffect(() => {
    if (!session) return;
    // إدخال البضاعة لمن يرى التكلفة فقط، لأن التكلفة إلزامية (القسم 11.9)
    if (!can(session.staff, "receive_stock")) {
      router.replace("/");
      return;
    }
    let cancelled = false;
    loadModels()
      .then((m) => !cancelled && setModels(m))
      .catch(() => !cancelled && setModels([]));
    loadPaymentMethods()
      .then((m) => !cancelled && setMethods(m))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [session, router]);

  const addImei = useCallback(
    async (raw: string) => {
      const imei = raw.replace(/\D/g, "");
      if (!isValidImei(imei)) {
        setMessage({ tone: "danger", text: t("errors.invalid_imei", { value: raw }) });
        return false;
      }
      const used = items.flatMap((i) => [i.imei, i.imei2]).filter(Boolean);
      if (used.includes(imei)) {
        setMessage({ tone: "danger", text: t("errors.duplicate_imei", { value: imei }) });
        return false;
      }
      try {
        if (await imeiInStock(imei)) {
          setMessage({ tone: "danger", text: t("errors.imei_in_stock", { value: imei }) });
          return false;
        }
      } catch {
        // بلا إنترنت: الفحص النهائي عند الحفظ
      }
      if (typeof target === "object") {
        const idx = target.imei2For;
        setItems((list) => list.map((it, i) => (i === idx ? { ...it, imei2: imei } : it)));
        setTarget("new");
        setMessage({ tone: "info", text: t("phones.imei2Added", { value: imei }) });
      } else {
        setItems((list) => [...list, { imei, imei2: null, color: color.trim() }]);
        setMessage({ tone: "info", text: t("phones.added", { value: imei }) });
      }
      return true;
    },
    [items, target, color, t],
  );

  if (!session || !models) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  const staff = session.staff;
  const started = session.shop.started;
  const canPrice = can(staff, "set_suggested_price");
  const model = models.find((m) => m.id === modelId) ?? null;
  const costValue = parseAmount(cost);
  const priceValue = parseAmount(price);

  function goToImeis(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    if (!model) return setMessage({ tone: "danger", text: t("phones.chooseModel") });
    // سعر الشراء إلزامي (القسم 11.9)
    if (costValue == null) return setMessage({ tone: "danger", text: t("errors.cost_required") });
    if (priceValue === undefined) return setMessage({ tone: "danger", text: t("errors.invalid_amount") });
    const extraProblem = extraCostError(extra, started, t);
    if (extraProblem) return setMessage({ tone: "danger", text: extraProblem });
    setStep("imeis");
  }

  async function submitManual(e: React.FormEvent) {
    e.preventDefault();
    if (!manual.trim()) return;
    if (await addImei(manual)) setManual("");
  }

  async function save() {
    if (!model || items.length === 0) return;
    setSaving(true);
    setMessage(null);
    try {
      const { data, error } = await supabase().rpc("receive_phones", {
        p_model_id: model.id,
        p_condition: condition,
        p_condition_note: condition === "used" ? conditionNote : null,
        p_cost: costValue ?? null,
        p_suggested_price: canPrice ? priceValue ?? null : null,
        p_source: started ? source : null,
        p_received_at: entryDateToTimestamp(date),
        p_phones: items.map((i) => ({ imei: i.imei, imei2: i.imei2, color: i.color || null })),
      });
      if (error) {
        setMessage({ tone: "danger", text: errorMessage(error, t) });
        return;
      }
      setSavedCount(data as number);
      // التكلفة الإضافية على الهواتف التي حُفظت للتو (القسم 11.9)
      if (extra.on) {
        try {
          const imeis = items.map((i) => i.imei);
          const { data: saved, error: idsError } = await supabase()
            .from("phones")
            .select("id")
            .eq("status", "in_stock")
            .in("imei", imeis);
          if (idsError) throw idsError;
          await saveExtraCost((saved ?? []).map((p) => p.id as string), extra, started);
        } catch (err) {
          setMessage({ tone: "danger", text: `${t("extraCost.failedAfterSave")} ${errorMessage(err, t)}` });
        }
      }
      setItems([]);
      setStep("done");
    } catch (err) {
      setMessage({ tone: "danger", text: errorMessage(err, t) });
    } finally {
      setSaving(false);
    }
  }

  const title = started ? t("home.receivePhones") : t("home.enterPhones");

  if (step === "done") {
    return (
      <Screen>
        <AppHeader title={title} />
        <Alert tone="info">{t("phones.saved", { count: savedCount })}</Alert>
        {message?.tone === "danger" && (
          <div className="mt-3">
            <Alert>{message.text}</Alert>
          </div>
        )}
        <div className="mt-6 flex flex-col gap-3">
          <Button onClick={() => setStep("imeis")}>{t("phones.sameBatchAgain")}</Button>
          <Button
            variant="secondary"
            onClick={() => {
              setModelId(null);
              setStep("batch");
            }}
          >
            {t("phones.newBatch")}
          </Button>
          <Link href="/stock" className="flex min-h-12 items-center justify-center rounded-xl border border-border">
            {t("home.stock")}
          </Link>
        </div>
      </Screen>
    );
  }

  if (step === "batch") {
    return (
      <Screen>
        <AppHeader title={title} />
        <form onSubmit={goToImeis} className="flex flex-col gap-5">
          <section className="flex flex-col gap-2">
            <h2 className="font-semibold">{t("phones.model")}</h2>
            <ModelPicker
              models={models}
              shopId={session.shop.id}
              value={modelId}
              onChange={(id) => setModelId(id || null)}
              onModelAdded={(m) => setModels((list) => [...(list ?? []), m])}
            />
          </section>

          <section className="flex flex-col gap-2">
            <h2 className="font-semibold">{t("phones.condition")}</h2>
            <div className="grid grid-cols-2 gap-2">
              {(["new", "used"] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={condition === c}
                  onClick={() => setCondition(c)}
                  className="min-h-12 rounded-xl border border-border aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary"
                >
                  {t(`phones.conditions.${c}`)}
                </button>
              ))}
            </div>
            {condition === "used" && (
              <input
                value={conditionNote}
                onChange={(e) => setConditionNote(e.target.value)}
                placeholder={t("phones.conditionNoteHint")}
                className={inputClass}
              />
            )}
          </section>

          <Field label={t("phones.cost")} hint={t("phones.costHint")}>
            <input required dir="ltr" inputMode="numeric" value={cost} onChange={(e) => setCost(e.target.value)} className={inputClass} />
          </Field>
          <ExtraCostFields value={extra} onChange={setExtra} methods={methods} started={started} perPhone />
          {canPrice && (
            <Field label={`${t("phones.suggestedPrice")} (${t("common.optional")})`} hint={t("phones.priceHint")}>
              <input dir="ltr" inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value)} className={inputClass} />
            </Field>
          )}

          {started && (
            <section className="flex flex-col gap-2">
              <h2 className="font-semibold">{t("stock.source")}</h2>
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
              {source === "capital" && <p className="text-xs text-muted">{t("stock.capitalHint")}</p>}
            </section>
          )}

          <Field label={t("stock.entryDate")} hint={t("stock.entryDateHint")}>
            <input type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
          </Field>

          {message && <Alert tone={message.tone}>{message.text}</Alert>}
          <Button type="submit">{t("phones.nextScan")}</Button>
        </form>
      </Screen>
    );
  }

  // الخطوة 2: أرقام IMEI
  return (
    <Screen>
      <AppHeader title={title} />

      <button
        type="button"
        onClick={() => setStep("batch")}
        className="mb-4 flex w-full flex-col items-start rounded-xl border border-border bg-surface px-4 py-3 text-start"
      >
        <span className="font-semibold" dir="ltr">{model ? modelLabel(model) : ""}</span>
        <span className="text-sm text-muted">
          {t(`phones.conditions.${condition}`)}
          {costValue != null && ` · ${t("phones.cost")}: ${formatMoney(costValue, t)}`}
          {extra.on && ` · ${t(`extraCost.kinds.${extra.kind}`)}: ${formatMoney(parseAmount(extra.amount) ?? 0, t)}`}
          {canPrice && priceValue != null && ` · ${t("phones.suggestedPrice")}: ${formatMoney(priceValue, t)}`}
        </span>
        <span className="text-xs text-primary">{t("phones.editBatch")}</span>
      </button>

      {typeof target === "object" && (
        <Alert tone="info">
          {t("phones.scanImei2For", { value: items[target.imei2For]?.imei ?? "" })}{" "}
          <button type="button" className="underline" onClick={() => setTarget("new")}>
            {t("common.cancel")}
          </button>
        </Alert>
      )}

      <div className="mt-3 flex flex-col gap-4">
        <ImeiScanner onDetect={(imei) => void addImei(imei)} />

        <form onSubmit={submitManual} className="flex flex-col gap-2">
          <Field label={t("phones.manualImei")} hint={t("phones.manualHint")}>
            <div className="flex gap-2">
              <input
                dir="ltr"
                inputMode="numeric"
                maxLength={15}
                value={manual}
                onChange={(e) => setManual(e.target.value.replace(/\D/g, ""))}
                className={`${inputClass} font-mono`}
              />
              <Button type="submit" variant="secondary" className="shrink-0">
                {t("phones.add")}
              </Button>
            </div>
          </Field>
        </form>

        <Field label={`${t("phones.colorNext")} (${t("common.optional")})`}>
          <input value={color} onChange={(e) => setColor(e.target.value)} className={inputClass} />
        </Field>

        {message && <Alert tone={message.tone}>{message.text}</Alert>}

        <section>
          <h2 className="mb-2 font-semibold">{t("phones.scannedList", { count: items.length })}</h2>
          {items.length === 0 ? (
            <p className="text-sm text-muted">{t("phones.noneYet")}</p>
          ) : (
            <ol className="flex flex-col gap-2">
              {items.map((it, i) => (
                <li key={it.imei} className="rounded-xl border border-border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono" dir="ltr">
                      {i + 1}. {it.imei}
                    </span>
                    <button
                      type="button"
                      onClick={() => setItems((list) => list.filter((_, j) => j !== i))}
                      aria-label={t("common.remove")}
                      className="flex size-9 items-center justify-center rounded-lg text-muted"
                    >
                      ✕
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                    {it.imei2 ? (
                      <span className="font-mono text-muted" dir="ltr">IMEI 2: {it.imei2}</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setTarget({ imei2For: i })}
                        className="rounded-lg border border-border px-2 py-1"
                      >
                        {t("phones.addImei2")}
                      </button>
                    )}
                    <input
                      value={it.color}
                      onChange={(e) => setItems((list) => list.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))}
                      placeholder={t("phones.color")}
                      className="min-h-9 flex-1 rounded-lg border border-border bg-background px-2"
                    />
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>

        <Button onClick={() => void save()} disabled={saving || items.length === 0}>
          {saving ? t("common.saving") : t("phones.saveCount", { count: items.length })}
        </Button>
      </div>
    </Screen>
  );
}

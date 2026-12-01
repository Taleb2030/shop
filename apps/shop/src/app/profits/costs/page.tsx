"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { EditCostSheet, type CostTarget } from "@/components/EditCostSheet";
import { Alert, Button, Loading, Screen, inputClass } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import {
  findPhonesByImei,
  loadAccessories,
  loadBatches,
  loadMissingCosts,
  loadModels,
  modelLabel,
  type Accessory,
  type Batch,
  type MissingCosts,
  type Model,
  type Phone,
} from "@/lib/data";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { useSession } from "@/lib/useSession";

// التكلفة (القسم 2.14، للمالك): المنتجات بلا تكلفة لإكمالها، وتعديل تكلفة أي هاتف (ولو مباعاً) أو أي دفعة.
// الربح يُصحَّح في يوم البيع الأصلي.

export default function CostsPage() {
  const router = useRouter();
  const { t, locale } = useI18n();
  const { session } = useSession("app");
  const [missing, setMissing] = useState<MissingCosts | null>(null);
  const [models, setModels] = useState<Model[]>([]);
  const [accessories, setAccessories] = useState<Accessory[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Phone[] | null>(null);
  const [openAcc, setOpenAcc] = useState<string | null>(null);
  const [editing, setEditing] = useState<CostTarget | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (session && (!session.shop.started || !can(session.staff, "edit_cost"))) router.replace("/");
  }, [session, router]);

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    Promise.all([loadMissingCosts(), loadModels(), loadAccessories(), loadBatches()])
      .then(([m, mo, a, b]) => {
        if (cancelled) return;
        setMissing(m);
        setModels(mo);
        setAccessories(a);
        setBatches(b);
      })
      .catch((err) => !cancelled && setError(errorMessage(err, t)));
    return () => {
      cancelled = true;
    };
  }, [session, version, t]);

  async function search(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      setFound(await findPhonesByImei(query));
    } catch (err) {
      setError(errorMessage(err, t));
    }
  }

  function labelOfModel(modelId: string) {
    const m = models.find((x) => x.id === modelId);
    return m ? modelLabel(m) : "—";
  }

  if (!session || (!missing && !error)) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  const total = (missing?.phones.length ?? 0) + (missing?.batches.length ?? 0);

  return (
    <Screen>
      <AppHeader title={t("costs.title")} back="/profits" />
      {error && <Alert>{error}</Alert>}

      <section className="mb-6">
        <h2 className="mb-2 font-semibold">{t("costs.missingTitle", { count: formatNumber(total) })}</h2>
        {total === 0 ? (
          <p className="text-sm text-muted">{t("costs.noneMissing")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {missing!.phones.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 rounded-xl border border-warning px-4 py-3 text-sm">
                <div className="min-w-0">
                  <p className="font-semibold" dir="ltr">{p.label}</p>
                  <p className="font-mono text-muted" dir="ltr">{p.imei}</p>
                  <p className="text-muted">{t(`costs.status.${p.status}`)}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditing({ kind: "phone", id: p.id, title: p.label, subtitle: p.imei, cost: null, extraCosts: p.extra_costs })}
                  className="shrink-0 rounded-lg border border-border px-3 py-1.5"
                >
                  {t("costs.complete")}
                </button>
              </li>
            ))}
            {missing!.batches.map((b) => (
              <li key={b.id} className="flex items-center justify-between gap-3 rounded-xl border border-warning px-4 py-3 text-sm">
                <div className="min-w-0">
                  <p className="font-semibold">{b.name}</p>
                  <p className="text-muted">
                    {t("costs.batchLine", { count: formatNumber(b.quantity_initial), left: formatNumber(b.quantity_remaining) })} · {formatDate(b.received_at, locale)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditing({ kind: "batch", id: b.id, title: b.name, subtitle: formatDate(b.received_at, locale), cost: null })}
                  className="shrink-0 rounded-lg border border-border px-3 py-1.5"
                >
                  {t("costs.complete")}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mb-6">
        <h2 className="mb-1 font-semibold">{t("costs.findPhone")}</h2>
        <p className="mb-2 text-sm text-muted">{t("costs.findPhoneHint")}</p>
        <form onSubmit={(e) => void search(e)} className="flex gap-2">
          <input dir="ltr" inputMode="numeric" value={query} onChange={(e) => setQuery(e.target.value.replace(/\D/g, ""))} placeholder="IMEI" className={`${inputClass} font-mono`} />
          <Button type="submit" variant="secondary">{t("costs.search")}</Button>
        </form>
        {found && found.length === 0 && <p className="mt-2 text-sm text-muted">{t("costs.noPhone")}</p>}
        {found && found.length > 0 && (
          <ul className="mt-2 flex flex-col gap-2">
            {found.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 text-sm">
                <div className="min-w-0">
                  <p className="font-semibold" dir="ltr">{labelOfModel(p.model_id)}</p>
                  <p className="font-mono text-muted" dir="ltr">{p.imei}</p>
                  <p className="text-muted">
                    {t(`costs.status.${p.status}`)} · {t("phones.cost")}: {p.cost == null ? t("stock.noCost") : formatMoney(p.cost, t)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditing({ kind: "phone", id: p.id, title: labelOfModel(p.model_id), subtitle: p.imei, cost: p.cost })}
                  className="shrink-0 rounded-lg border border-border px-3 py-1.5"
                >
                  {p.cost == null ? t("costs.complete") : t("costs.edit")}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="mb-1 font-semibold">{t("costs.batches")}</h2>
        <p className="mb-2 text-sm text-muted">{t("costs.batchesHint")}</p>
        <ul className="flex flex-col gap-2">
          {accessories.map((a) => (
            <li key={a.id} className="rounded-xl border border-border">
              <button
                type="button"
                aria-expanded={openAcc === a.id}
                onClick={() => setOpenAcc(openAcc === a.id ? null : a.id)}
                className="flex w-full items-center justify-between px-4 py-3 text-start text-sm"
              >
                <span className="font-semibold">{a.name}</span>
                <span className="text-muted">{a.category}</span>
              </button>
              {openAcc === a.id && (
                <ul className="flex flex-col divide-y divide-border border-t border-border text-sm">
                  {batches
                    .filter((b) => b.accessory_id === a.id)
                    .map((b) => (
                      <li key={b.id} className="flex items-center justify-between gap-2 px-4 py-2">
                        <span className="text-muted">
                          {formatDate(b.received_at, locale)} · {t("costs.batchLine", { count: formatNumber(b.quantity_initial), left: formatNumber(b.quantity_remaining) })} ·{" "}
                          {b.unit_cost == null ? <span className="text-warning">{t("stock.noCost")}</span> : formatMoney(b.unit_cost, t)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setEditing({ kind: "batch", id: b.id, title: a.name, subtitle: formatDate(b.received_at, locale), cost: b.unit_cost })}
                          className="shrink-0 rounded-lg border border-border px-2 py-1"
                        >
                          {b.unit_cost == null ? t("costs.complete") : t("costs.edit")}
                        </button>
                      </li>
                    ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </section>

      {editing && (
        <EditCostSheet
          target={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setFound(null);
            setVersion((v) => v + 1);
          }}
        />
      )}
    </Screen>
  );
}

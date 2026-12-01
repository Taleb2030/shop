"use client";

import { useState } from "react";
import { Sheet } from "./Sheet";
import { Alert, Button, Field, inputClass } from "./ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import { formatMoney, parseAmount } from "@/lib/format";
import { supabase } from "@/lib/supabase";

// تعديل التكلفة (القسم 2.14، للمالك): لهاتف أو دفعة إكسسوار، في المخزون أو مباعة.
// الربح يُصحَّح في يوم البيع الأصلي، ويُسجَّل في «تعديلات التكلفة».

export type CostTarget =
  | { kind: "phone"; id: string; title: string; subtitle?: string; cost: number | null; extraCosts?: number }
  | { kind: "batch"; id: string; title: string; subtitle?: string; cost: number | null };

export function EditCostSheet({ target, onClose, onSaved }: { target: CostTarget; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [value, setValue] = useState(target.cost?.toString() ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const missing = target.cost == null;
  const extra = target.kind === "phone" ? (target.extraCosts ?? 0) : 0;

  async function save() {
    const v = parseAmount(value);
    if (v == null) return setError(t("errors.cost_required"));
    setBusy(true);
    setError(null);
    try {
      const { error: rpcError } = await supabase().rpc("edit_cost", {
        p_phone_id: target.kind === "phone" ? target.id : null,
        p_batch_id: target.kind === "batch" ? target.id : null,
        p_new_cost: v,
      });
      if (rpcError) return setError(errorMessage(rpcError, t));
      onSaved();
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={missing ? t("costs.complete") : t("costs.edit")} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div>
          <p className="font-semibold" dir="auto">{target.title}</p>
          {target.subtitle && <p className="font-mono text-sm text-muted" dir="ltr">{target.subtitle}</p>}
          <p className="mt-1 text-sm text-muted">
            {t("costs.current")}: {missing ? <span className="text-warning">{t("stock.noCost")}</span> : formatMoney(target.cost, t)}
          </p>
        </div>
        <Field
          label={target.kind === "batch" ? t("accessories.unitCost") : missing ? t("costs.purchasePrice") : t("phones.cost")}
          hint={missing && extra > 0 ? t("costs.extraAdded", { amount: formatMoney(extra, t) }) : undefined}
        >
          <input dir="ltr" inputMode="numeric" autoFocus value={value} onChange={(e) => setValue(e.target.value)} className={inputClass} />
        </Field>
        <p className="text-sm text-muted">{t("costs.effectHint")}</p>
        {error && <Alert>{error}</Alert>}
        <Button onClick={() => void save()} disabled={busy}>
          {busy ? t("common.saving") : t("common.save")}
        </Button>
      </div>
    </Sheet>
  );
}

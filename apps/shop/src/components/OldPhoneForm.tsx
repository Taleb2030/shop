"use client";

import { useState } from "react";
import { isValidImei } from "@phone-shops/core";
import { useI18n } from "@/i18n/I18nProvider";
import type { Model } from "@/lib/data";
import { ImeiScanner } from "./ImeiScanner";
import { ModelPicker } from "./ModelPicker";
import { Alert, Field, inputClass } from "./ui";

// الهاتف القديم من الزبون: في المبادلة وفي شراء المستعمل (القسم 2.9). حالته «مستعمل» دائماً.
export interface OldPhone {
  model_id: string | null;
  imei: string;
  imei2: string;
  color: string;
  condition_note: string;
}

export const EMPTY_OLD_PHONE: OldPhone = { model_id: null, imei: "", imei2: "", color: "", condition_note: "" };

export function oldPhoneError(p: OldPhone, t: (k: string, v?: Record<string, string | number>) => string): string | null {
  if (!p.model_id) return t("phones.chooseModel");
  if (!isValidImei(p.imei)) return t("errors.invalid_imei", { value: p.imei });
  if (p.imei2 && (!isValidImei(p.imei2) || p.imei2 === p.imei)) return t("errors.invalid_imei", { value: p.imei2 });
  return null;
}

export function OldPhoneForm({
  value,
  onChange,
  models,
  onModelAdded,
  shopId,
}: {
  value: OldPhone;
  onChange: (v: OldPhone) => void;
  models: Model[];
  onModelAdded: (m: Model) => void;
  shopId: string;
}) {
  const { t } = useI18n();
  const [scanned, setScanned] = useState<string | null>(null);
  const set = (patch: Partial<OldPhone>) => onChange({ ...value, ...patch });

  return (
    <div className="flex flex-col gap-4">
      <ModelPicker
        models={models}
        shopId={shopId}
        value={value.model_id}
        onChange={(id) => set({ model_id: id || null })}
        onModelAdded={onModelAdded}
      />
      <ImeiScanner
        onDetect={(imei) => {
          // أول مسح = IMEI، والثاني (إن اختلف) = IMEI الثاني
          if (!value.imei) set({ imei });
          else if (imei !== value.imei && !value.imei2) set({ imei2: imei });
          setScanned(imei);
        }}
      />
      {scanned && <Alert tone="info">{t("phones.added", { value: scanned })}</Alert>}
      <Field label="IMEI" hint={t("phones.manualHint")}>
        <input
          dir="ltr"
          inputMode="numeric"
          maxLength={15}
          value={value.imei}
          onChange={(e) => set({ imei: e.target.value.replace(/\D/g, "") })}
          className={`${inputClass} font-mono`}
        />
      </Field>
      <Field label={`IMEI 2 (${t("common.optional")})`}>
        <input
          dir="ltr"
          inputMode="numeric"
          maxLength={15}
          value={value.imei2}
          onChange={(e) => set({ imei2: e.target.value.replace(/\D/g, "") })}
          className={`${inputClass} font-mono`}
        />
      </Field>
      <Field label={`${t("phones.color")} (${t("common.optional")})`}>
        <input value={value.color} onChange={(e) => set({ color: e.target.value })} className={inputClass} />
      </Field>
      <Field label={`${t("phones.conditionNoteHint")} (${t("common.optional")})`}>
        <input value={value.condition_note} onChange={(e) => set({ condition_note: e.target.value })} className={inputClass} />
      </Field>
    </div>
  );
}

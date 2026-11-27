"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { searchCustomers, type Customer } from "@/lib/data";
import { Field, inputClass } from "./ui";

// منع تكرار الزبائن (القسم 2.8): عند كتابة الاسم تظهر قائمة بمن سُجّلوا بنفس الاسم،
// فيُختار أحدهم، أو يبقى الاسم المكتوب لزبون جديد (مع هاتف اختياري).
export type CustomerChoice = { kind: "existing"; customer: Customer } | { kind: "new"; name: string; phone: string };

export function CustomerPicker({
  value,
  onChange,
  nameRequired = true,
}: {
  value: CustomerChoice;
  onChange: (v: CustomerChoice) => void;
  /** الاسم إجباري مع الدين؛ في البيع غير الآجل يكفي رقم الهاتف (القسم 2.8). */
  nameRequired?: boolean;
}) {
  const { t } = useI18n();
  const [matches, setMatches] = useState<Customer[]>([]);
  const typed = value.kind === "new" ? value.name : "";

  useEffect(() => {
    if (value.kind !== "new") return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const found = await searchCustomers(typed);
        if (!cancelled) setMatches(found.filter((c) => c.name));
      } catch {
        if (!cancelled) setMatches([]);
      }
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [typed, value.kind]);

  if (value.kind === "existing") {
    const c = value.customer;
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-primary bg-surface px-4 py-3">
        <div>
          <p className="font-semibold">{c.name}</p>
          {c.phone && <p className="text-sm text-muted" dir="ltr">{c.phone}</p>}
          <p className="text-xs text-muted">{t("customers.existing")}</p>
        </div>
        <button
          type="button"
          onClick={() => onChange({ kind: "new", name: c.name ?? "", phone: "" })}
          className="min-h-10 rounded-lg border border-border px-3 text-sm"
        >
          {t("customers.change")}
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <Field label={nameRequired ? t("customers.name") : `${t("customers.name")} (${t("common.optional")})`}>
        <input
          required={nameRequired}
          value={value.name}
          onChange={(e) => onChange({ ...value, name: e.target.value })}
          autoComplete="off"
          className={inputClass}
        />
      </Field>
      {matches.length > 0 && (
        <div className="rounded-xl border border-border p-2">
          <p className="px-2 pb-1 text-xs text-muted">{t("customers.sameName")}</p>
          <ul className="flex flex-col">
            {matches.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => onChange({ kind: "existing", customer: c })}
                  className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-2 text-start active:bg-surface"
                >
                  <span>{c.name}</span>
                  {c.phone && <span className="text-sm text-muted" dir="ltr">{c.phone}</span>}
                </button>
              </li>
            ))}
          </ul>
          <p className="px-2 pt-1 text-xs text-muted">{t("customers.orNew")}</p>
        </div>
      )}
      <Field label={`${t("customers.phone")} (${t("common.optional")})`}>
        <input
          type="tel"
          dir="ltr"
          inputMode="numeric"
          value={value.phone}
          onChange={(e) => onChange({ ...value, phone: e.target.value.replace(/[^\d+]/g, "") })}
          className={inputClass}
        />
      </Field>
    </div>
  );
}

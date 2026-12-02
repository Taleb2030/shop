"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { FunctionsFetchError, FunctionsHttpError } from "@supabase/supabase-js";
import { AdminShell } from "@/components/AdminShell";
import { supabase } from "@/lib/supabase";
import { errorText, t } from "@/i18n/t";

// إنشاء محل (القسم 2.17). مدة التجربة والسعر يُملآن من إعدادات اللوحة، ويمكن تغييرهما لكل محل (11.3).
interface FormState {
  name: string;
  login_code: string;
  owner_name: string;
  owner_phone: string;
  city: string;
  trial_days: string;
  monthly_price: string;
  temp_password: string;
}

const EMPTY: FormState = {
  name: "",
  login_code: "",
  owner_name: "",
  owner_phone: "",
  city: "",
  trial_days: "",
  monthly_price: "",
  temp_password: "",
};

const inputClass = "min-h-11 w-full rounded-lg border border-border bg-background px-3";

function Field({
  label,
  hint,
  optional,
  children,
}: {
  label: string;
  hint?: string;
  optional?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-sm font-medium">
        {label}
        {optional && <span className="font-normal text-muted"> ({t("common.optional")})</span>}
      </span>
      {children}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

function toInt(value: string): number | null {
  const trimmed = value.trim();
  return /^\d+$/.test(trimmed) ? Number(trimmed) : null;
}

async function functionErrorKey(error: unknown): Promise<string> {
  if (error instanceof FunctionsHttpError) {
    try {
      const body = await error.context.json();
      if (typeof body?.error === "string") return body.error;
    } catch {
      // الرد ليس JSON
    }
    return "unknown";
  }
  if (error instanceof FunctionsFetchError) return "network";
  return "unknown";
}

function CreateShopForm() {
  const [form, setForm] = useState<FormState>(EMPTY);
  const [defaults, setDefaults] = useState<Pick<FormState, "trial_days" | "monthly_price">>({ trial_days: "", monthly_price: "" });

  // القيم الافتراضية من الإعدادات، إن لم يكتب شيئاً بعد
  useEffect(() => {
    let cancelled = false;
    supabase()
      .from("platform_settings")
      .select("default_monthly_price, default_trial_days")
      .single()
      .then(({ data }) => {
        if (cancelled || !data) return;
        const d = { trial_days: data.default_trial_days?.toString() ?? "", monthly_price: data.default_monthly_price?.toString() ?? "" };
        setDefaults(d);
        setForm((f) => ({ ...f, trial_days: f.trial_days || d.trial_days, monthly_price: f.monthly_price || d.monthly_price }));
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [createdCode, setCreatedCode] = useState<string | null>(null);

  const set = (key: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const trialDays = toInt(form.trial_days);
    if (trialDays == null) return setError(errorText("invalid_trial_days"));
    const monthlyPrice = toInt(form.monthly_price);
    if (monthlyPrice == null) return setError(errorText("invalid_monthly_price"));

    setBusy(true);
    try {
      const { data, error: fnError } = await supabase().functions.invoke("admin-create-shop", {
        body: {
          name: form.name.trim(),
          login_code: form.login_code.trim().toLowerCase(),
          owner_name: form.owner_name.trim(),
          owner_phone: form.owner_phone.trim(),
          city: form.city.trim() || null,
          trial_days: trialDays,
          monthly_price: monthlyPrice,
          temp_password: form.temp_password,
        },
      });
      if (fnError) {
        setError(errorText(await functionErrorKey(fnError)));
        return;
      }
      setCreatedCode((data as { login_code: string }).login_code);
      setForm({ ...EMPTY, ...defaults }); // كلمة المرور لا تبقى في الذاكرة بعد الإنشاء
      setShowPassword(false);
    } catch {
      setError(errorText("network"));
    } finally {
      setBusy(false);
    }
  }

  if (createdCode) {
    return (
      <section className="rounded-xl border border-border p-6">
        <h2 className="text-xl font-bold text-success">{t("createShop.successTitle")}</h2>
        <p className="mt-3 text-lg">
          {t("createShop.successCodeLabel")}{" "}
          <span dir="ltr" className="font-mono font-bold">{createdCode}</span>
        </p>
        <p className="mt-3 text-sm text-muted">{t("createShop.successHint")}</p>
        <div className="mt-6 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setCreatedCode(null)}
            className="min-h-11 rounded-lg bg-foreground px-4 font-medium text-background"
          >
            {t("createShop.createAnother")}
          </button>
          <Link href="/shops" className="flex min-h-11 items-center rounded-lg border border-border px-4">
            {t("createShop.backToList")}
          </Link>
        </div>
      </section>
    );
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
      <Field label={t("createShop.name")}>
        <input required value={form.name} onChange={set("name")} className={inputClass} />
      </Field>
      <Field label={t("createShop.loginCode")} hint={t("createShop.loginCodeHint")}>
        <input
          required
          dir="ltr"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          pattern="[a-z0-9]{3,20}"
          maxLength={20}
          value={form.login_code}
          onChange={(e) => setForm((f) => ({ ...f, login_code: e.target.value.toLowerCase() }))}
          className={`${inputClass} font-mono`}
        />
      </Field>
      <Field label={t("createShop.ownerName")}>
        <input required value={form.owner_name} onChange={set("owner_name")} className={inputClass} />
      </Field>
      <Field label={t("createShop.ownerPhone")} hint={t("createShop.ownerPhoneHint")}>
        <input
          required
          dir="ltr"
          type="tel"
          inputMode="numeric"
          pattern="[0-9]{8}"
          maxLength={8}
          value={form.owner_phone}
          onChange={(e) => setForm((f) => ({ ...f, owner_phone: e.target.value.replace(/\D/g, "") }))}
          className={inputClass}
        />
      </Field>
      <Field label={t("createShop.city")} optional>
        <input value={form.city} onChange={set("city")} className={inputClass} />
      </Field>
      <Field label={t("createShop.trialDays")}>
        <input
          required
          dir="ltr"
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          value={form.trial_days}
          onChange={set("trial_days")}
          className={inputClass}
        />
      </Field>
      <Field label={t("createShop.monthlyPrice")}>
        <input
          required
          dir="ltr"
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          value={form.monthly_price}
          onChange={set("monthly_price")}
          className={inputClass}
        />
      </Field>
      <Field label={t("createShop.tempPassword")} hint={t("createShop.tempPasswordHint")}>
        <div className="flex gap-2">
          <input
            required
            dir="ltr"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            minLength={6}
            value={form.temp_password}
            onChange={set("temp_password")}
            className={inputClass}
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            className="min-h-11 shrink-0 rounded-lg border border-border px-3 text-sm"
          >
            {showPassword ? t("createShop.hidePassword") : t("createShop.showPassword")}
          </button>
        </div>
      </Field>

      {error && (
        <p role="alert" className="rounded-lg bg-danger-bg px-3 py-2 text-sm text-danger sm:col-span-2">
          {error}
        </p>
      )}

      <div className="sm:col-span-2">
        <button
          type="submit"
          disabled={busy}
          className="min-h-11 w-full rounded-lg bg-foreground px-4 font-medium text-background disabled:opacity-60 sm:w-auto"
        >
          {busy ? t("createShop.submitting") : t("createShop.submit")}
        </button>
      </div>
    </form>
  );
}

export default function NewShopPage() {
  return (
    <AdminShell
      title={t("createShop.title")}
      action={
        <Link href="/shops" className="flex min-h-11 items-center rounded-lg border border-border px-4 text-sm">
          {t("common.back")}
        </Link>
      }
    >
      <div className="max-w-3xl">
        <CreateShopForm />
      </div>
    </AdminShell>
  );
}

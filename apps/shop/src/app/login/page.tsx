"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { FunctionsFetchError, FunctionsHttpError } from "@supabase/supabase-js";
import { Alert, Button, Field, Loading, Screen, inputClass } from "@/components/ui";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { useI18n } from "@/i18n/I18nProvider";
import { getDeviceId, getRememberedShopCode, rememberShopCode, takeLoginNotice } from "@/lib/device";
import { supabase } from "@/lib/supabase";
import { loadSession, routeFor } from "@/lib/session";

// الدخول بثلاث خطوات (القسم 2.1): رمز المحل ← اسم المستخدم ← كلمة المرور.
// ثم الجهاز النشط: إن كان الحساب مفتوحاً على جهاز آخر يُسأل عن نقل الجلسة.

interface StaffChoice {
  staff_id: string;
  display_name: string;
  role: "owner" | "employee";
}

type Step = "starting" | "code" | "name" | "password" | "transfer";

interface LoginError {
  error?: string;
  attempts_left?: number;
  locked_until?: string;
}

async function readFunctionError(error: unknown): Promise<LoginError> {
  if (error instanceof FunctionsHttpError) {
    try {
      return (await error.context.json()) as LoginError;
    } catch {
      return { error: "unknown" };
    }
  }
  if (error instanceof FunctionsFetchError) return { error: "network" };
  return { error: "unknown" };
}

export default function LoginPage() {
  const router = useRouter();
  const { t } = useI18n();

  const [step, setStep] = useState<Step>("starting");
  const [code, setCode] = useState("");
  const [staffList, setStaffList] = useState<StaffChoice[]>([]);
  const [chosen, setChosen] = useState<StaffChoice | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function fetchList(shopCode: string): Promise<StaffChoice[] | null> {
    const { data, error: rpcError } = await supabase().rpc("get_shop_login_list", { p_login_code: shopCode });
    if (rpcError) throw rpcError;
    const list = (data ?? []) as StaffChoice[];
    return list.length > 0 ? list : null;
  }

  async function goToApp() {
    const state = await loadSession();
    if (state.kind === "ok") router.replace(routeFor(state.session));
  }

  // البداية: إن كانت هناك جلسة نذهب إلى التطبيق؛ وإلا نبدأ من رمز المحل المحفوظ إن وُجد.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const n = takeLoginNotice();
      if (n) setNotice(n);
      try {
        const state = await loadSession();
        if (cancelled) return;
        if (state.kind === "ok") {
          router.replace(routeFor(state.session));
          return;
        }
        if (state.kind === "device_replaced") {
          await supabase().auth.signOut({ scope: "local" });
        }
        const saved = getRememberedShopCode();
        if (saved) {
          const list = await fetchList(saved);
          if (cancelled) return;
          if (list) {
            setCode(saved);
            setStaffList(list);
            setStep("name");
            return;
          }
          rememberShopCode(null);
        }
      } catch {
        // بلا إنترنت: نبدأ من رمز المحل
      }
      if (!cancelled) setStep("code");
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  async function submitCode(e: React.FormEvent) {
    e.preventDefault();
    const shopCode = code.trim().toLowerCase();
    if (!shopCode) return;
    setBusy(true);
    setError(null);
    try {
      const list = await fetchList(shopCode);
      if (!list) {
        setError(t("errors.shop_not_found"));
        return;
      }
      rememberShopCode(shopCode);
      setCode(shopCode);
      setStaffList(list);
      setStep("name");
    } catch {
      setError(t("errors.network"));
    } finally {
      setBusy(false);
    }
  }

  function changeShop() {
    rememberShopCode(null);
    setCode("");
    setStaffList([]);
    setChosen(null);
    setError(null);
    setStep("code");
  }

  function chooseStaff(s: StaffChoice) {
    setChosen(s);
    setPassword("");
    setError(null);
    setStep("password");
  }

  async function submitPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!chosen) return;
    setBusy(true);
    setError(null);
    try {
      const sb = supabase();
      const { data, error: fnError } = await sb.functions.invoke("shop-login", {
        body: { login_code: code, staff_id: chosen.staff_id, password },
      });
      if (fnError) {
        const info = await readFunctionError(fnError);
        if (info.error === "account_locked" && info.locked_until) {
          const minutes = Math.max(1, Math.ceil((new Date(info.locked_until).getTime() - Date.now()) / 60_000));
          setError(t("errors.account_locked", { minutes }));
        } else if (info.error === "invalid_credentials" && info.attempts_left != null) {
          setError(`${t("errors.invalid_credentials")} ${t("errors.attempts_left", { count: info.attempts_left })}`);
        } else {
          setError(t(`errors.${info.error ?? "unknown"}`));
        }
        return;
      }
      const { session } = data as { session: { access_token: string; refresh_token: string } };
      const { error: setError_ } = await sb.auth.setSession({
        access_token: session.access_token,
        refresh_token: session.refresh_token,
      });
      if (setError_) throw setError_;
      setPassword("");

      const { data: claim, error: claimError } = await sb.rpc("claim_device", { p_device_id: getDeviceId() });
      if (claimError) throw claimError;
      if (claim === "other_device_active") {
        setStep("transfer");
        return;
      }
      await goToApp();
    } catch {
      setError(t("errors.network"));
    } finally {
      setBusy(false);
    }
  }

  async function transfer(yes: boolean) {
    setBusy(true);
    setError(null);
    try {
      const sb = supabase();
      if (!yes) {
        await sb.auth.signOut({ scope: "local" });
        setStep("name");
        return;
      }
      const { error: claimError } = await sb.rpc("claim_device", { p_device_id: getDeviceId(), p_force: true });
      if (claimError) throw claimError;
      await goToApp();
    } catch {
      setError(t("errors.network"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <header className="flex flex-col gap-4">
        <LanguageSwitcher />
        <div className="mt-4 flex flex-col items-center gap-3 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/icon-192.png" alt="" className="size-20 rounded-3xl shadow-lg shadow-primary/20" />
          <h1 className="text-3xl font-bold text-primary">{t("app.name")}</h1>
          <p className="text-muted">{t("login.title")}</p>
        </div>
      </header>

      <section className="mt-8 flex flex-col gap-4">
        {notice && <Alert tone="info">{t(`login.notice.${notice}`)}</Alert>}

        {step === "starting" && <Loading label={t("common.loading")} />}

        {step === "code" && (
          <form onSubmit={submitCode} className="flex flex-col gap-4">
            <Field label={t("login.shopCode")} hint={t("login.shopCodeHint")}>
              <input
                dir="ltr"
                autoFocus
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoComplete="organization"
                value={code}
                onChange={(e) => setCode(e.target.value.toLowerCase())}
                className={`${inputClass} font-mono`}
              />
            </Field>
            {error && <Alert>{error}</Alert>}
            <Button type="submit" disabled={busy || !code.trim()}>
              {busy ? t("login.checking") : t("login.next")}
            </Button>
          </form>
        )}

        {step === "name" && (
          <>
            <div className="flex items-center justify-between gap-2">
              <span dir="ltr" className="font-mono text-muted">{code}</span>
              <Button variant="ghost" onClick={changeShop} className="min-h-10 px-2 text-sm">
                {t("login.changeShop")}
              </Button>
            </div>
            <h2 className="text-lg font-semibold">{t("login.whoAreYou")}</h2>
            {error && <Alert>{error}</Alert>}
            <ul className="grid gap-3 sm:grid-cols-2">
              {staffList.map((s) => (
                <li key={s.staff_id}>
                  <button
                    type="button"
                    onClick={() => chooseStaff(s)}
                    className="flex min-h-16 w-full flex-col items-start justify-center rounded-xl border border-border bg-surface px-4 text-start active:opacity-70"
                  >
                    <span className="text-lg font-semibold">{s.display_name}</span>
                    <span className="text-xs text-muted">{t(`roles.${s.role}`)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}

        {step === "password" && chosen && (
          <form onSubmit={submitPassword} className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-lg font-semibold">{chosen.display_name}</p>
                <p className="text-xs text-muted">{t(`roles.${chosen.role}`)}</p>
              </div>
              <Button variant="secondary" onClick={() => setStep("name")} className="min-h-10 text-sm">
                {t("common.back")}
              </Button>
            </div>
            <Field label={t("login.password")}>
              <input
                type="password"
                dir="ltr"
                autoFocus
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={inputClass}
              />
            </Field>
            {error && <Alert>{error}</Alert>}
            <Button type="submit" disabled={busy || !password}>
              {busy ? t("login.signingIn") : t("login.signIn")}
            </Button>
          </form>
        )}

        {step === "transfer" && (
          <div className="flex flex-col gap-4">
            <h2 className="text-lg font-semibold">{t("login.transferTitle")}</h2>
            <p>{t("login.transferQuestion")}</p>
            {error && <Alert>{error}</Alert>}
            <Button onClick={() => void transfer(true)} disabled={busy}>
              {t("login.transferYes")}
            </Button>
            <Button variant="secondary" onClick={() => void transfer(false)} disabled={busy}>
              {t("login.transferNo")}
            </Button>
          </div>
        )}
      </section>
    </Screen>
  );
}

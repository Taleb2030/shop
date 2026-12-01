"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { Sheet } from "@/components/Sheet";
import { Alert, Button, Field, Loading, Screen, inputClass } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import { loadStaff, type StaffMember } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { invokeFunction } from "@/lib/functions";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/useSession";

// البائعون وصلاحياتهم (القسم 2.1، 2.2، 11.12). المالك فقط.
// إنشاء الحساب وإعادة تعيين كلمته عبر Edge Functions (create-staff، reset-staff-password).
// البائع لا يُحذف أبداً، بل يُوقف، واسمه يبقى في السجلات.

const MIN_PASSWORD = 6; // القسم 11.3

type Editing = { kind: "new" } | { kind: "edit"; member: StaffMember };

export default function StaffPage() {
  const router = useRouter();
  const { t, locale } = useI18n();
  const { session } = useSession("app");
  const [list, setList] = useState<StaffMember[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (session && !can(session.staff, "manage_staff")) router.replace("/settings");
  }, [session, router]);

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    loadStaff()
      .then((l) => !cancelled && setList(l))
      .catch((err) => !cancelled && setError(errorMessage(err, t)));
    return () => {
      cancelled = true;
    };
  }, [session, version, t]);

  if (!session || (!list && !error)) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  const sorted = [...(list ?? [])].sort(
    (a, b) => Number(b.role === "owner") - Number(a.role === "owner") || Number(b.is_active) - Number(a.is_active) || a.display_name.localeCompare(b.display_name),
  );

  function done(message: string) {
    setEditing(null);
    setNotice(message);
    setVersion((v) => v + 1);
  }

  return (
    <Screen>
      <AppHeader
        title={t("settings.staff.title")}
        back="/settings"
        action={
          <button type="button" onClick={() => setEditing({ kind: "new" })} className="shrink-0 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-on-primary">
            {t("settings.staff.add")}
          </button>
        }
      />
      {error && <Alert>{error}</Alert>}
      {notice && (
        <div className="mb-3">
          <Alert tone="info">{notice}</Alert>
        </div>
      )}

      <ul className="flex flex-col gap-2">
        {sorted.map((m) => (
          <li key={m.id}>
            <button
              type="button"
              onClick={() => setEditing({ kind: "edit", member: m })}
              className={`flex w-full items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 text-start ${m.is_active ? "" : "opacity-60"}`}
            >
              <span className="min-w-0">
                <span className="block font-semibold">{m.display_name}</span>
                <span className="block text-sm text-muted">
                  {m.role === "owner"
                    ? t("roles.owner")
                    : [
                        t("roles.employee"),
                        m.can_see_cost ? t("settings.staff.seesCost") : null,
                        m.can_buy_used ? t("settings.staff.buysUsed") : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                </span>
                <span className="block text-xs text-muted">
                  {!m.is_active
                    ? t("settings.staff.stopped")
                    : m.must_change_password
                      ? t("settings.staff.mustChange")
                      : m.last_login_at
                        ? t("settings.staff.lastLogin", { date: formatDate(m.last_login_at, locale) })
                        : t("settings.staff.neverLoggedIn")}
                </span>
              </span>
              <span className="shrink-0 text-sm text-primary">{t("common.edit")}</span>
            </button>
          </li>
        ))}
      </ul>

      {editing?.kind === "new" && <NewStaffSheet onClose={() => setEditing(null)} onDone={done} />}
      {editing?.kind === "edit" && <EditStaffSheet member={editing.member} onClose={() => setEditing(null)} onDone={done} />}
    </Screen>
  );
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start gap-3 rounded-xl border border-border px-4 py-3">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 size-5 shrink-0" />
      <span>
        <span className="block font-medium">{label}</span>
        <span className="block text-sm text-muted">{hint}</span>
      </span>
    </label>
  );
}

function NewStaffSheet({ onClose, onDone }: { onClose: () => void; onDone: (message: string) => void }) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [seesCost, setSeesCost] = useState(false);
  const [buysUsed, setBuysUsed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim()) return setError(t("errors.invalid_staff_name"));
    if (password.length < MIN_PASSWORD) return setError(t("errors.password_too_short"));
    setBusy(true);
    try {
      await invokeFunction("create-staff", {
        display_name: name,
        temp_password: password,
        can_see_cost: seesCost,
        can_buy_used: buysUsed,
      });
      onDone(t("settings.staff.created", { name: name.trim() }));
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={t("settings.staff.add")} onClose={onClose}>
      <form onSubmit={save} className="flex flex-col gap-4">
        <Field label={t("settings.staff.name")} hint={t("settings.staff.nameHint")}>
          <input required value={name} maxLength={40} onChange={(e) => setName(e.target.value)} className={inputClass} />
        </Field>
        <Field label={t("settings.staff.tempPassword")} hint={t("settings.staff.tempPasswordHint")}>
          <input required dir="ltr" autoComplete="off" minLength={MIN_PASSWORD} value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} />
        </Field>
        <Toggle label={t("settings.staff.seesCost")} hint={t("settings.staff.seesCostHint")} checked={seesCost} onChange={setSeesCost} />
        <Toggle label={t("settings.staff.buysUsed")} hint={t("settings.staff.buysUsedHint")} checked={buysUsed} onChange={setBuysUsed} />
        {error && <Alert>{error}</Alert>}
        <Button type="submit" disabled={busy}>
          {busy ? t("common.saving") : t("settings.staff.create")}
        </Button>
      </form>
    </Sheet>
  );
}

function EditStaffSheet({ member, onClose, onDone }: { member: StaffMember; onClose: () => void; onDone: (message: string) => void }) {
  const { t } = useI18n();
  const isOwner = member.role === "owner";
  const [name, setName] = useState(member.display_name);
  const [seesCost, setSeesCost] = useState(member.can_see_cost);
  const [buysUsed, setBuysUsed] = useState(member.can_buy_used);
  const [password, setPassword] = useState("");
  const [confirmStop, setConfirmStop] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const { error: rpcError } = await supabase().rpc(fn, args);
    if (rpcError) throw rpcError;
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await rpc("update_staff", { p_staff_id: member.id, p_name: name, p_can_see_cost: seesCost, p_can_buy_used: buysUsed });
      onDone(t("settings.saved"));
    });
  };

  const reset = () => {
    if (password.length < MIN_PASSWORD) return setError(t("errors.password_too_short"));
    void run(async () => {
      await invokeFunction("reset-staff-password", { staff_id: member.id, temp_password: password });
      onDone(t("settings.staff.resetDone", { name: member.display_name }));
    });
  };

  const setActive = (active: boolean) =>
    void run(async () => {
      await rpc("set_staff_active", { p_staff_id: member.id, p_active: active });
      onDone(t(active ? "settings.staff.reactivated" : "settings.staff.stoppedDone", { name: member.display_name }));
    });

  return (
    <Sheet title={member.display_name} onClose={onClose}>
      <form onSubmit={save} className="flex flex-col gap-4">
        <Field label={t("settings.staff.name")} hint={t("settings.staff.nameHint")}>
          <input required value={name} maxLength={40} onChange={(e) => setName(e.target.value)} className={inputClass} />
        </Field>
        {isOwner ? (
          <p className="text-sm text-muted">{t("settings.staff.ownerHint")}</p>
        ) : (
          <>
            <Toggle label={t("settings.staff.seesCost")} hint={t("settings.staff.seesCostHint")} checked={seesCost} onChange={setSeesCost} />
            <Toggle label={t("settings.staff.buysUsed")} hint={t("settings.staff.buysUsedHint")} checked={buysUsed} onChange={setBuysUsed} />
          </>
        )}
        <Button type="submit" disabled={busy}>
          {busy ? t("common.saving") : t("common.save")}
        </Button>
      </form>

      {!isOwner && (
        <div className="mt-6 flex flex-col gap-4 border-t border-border pt-4">
          <section className="flex flex-col gap-2">
            <h3 className="font-semibold">{t("settings.staff.resetTitle")}</h3>
            <p className="text-sm text-muted">{t("settings.staff.resetHint")}</p>
            <input
              dir="ltr"
              autoComplete="off"
              aria-label={t("settings.staff.tempPassword")}
              placeholder={t("settings.staff.tempPassword")}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={inputClass}
            />
            <Button variant="secondary" onClick={reset} disabled={busy || !password}>
              {t("settings.staff.reset")}
            </Button>
          </section>

          <section className="flex flex-col gap-2">
            {member.is_active ? (
              <>
                <h3 className="font-semibold">{t("settings.staff.stopTitle")}</h3>
                <p className="text-sm text-muted">{t("settings.staff.stopHint")}</p>
                {confirmStop ? (
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="secondary" onClick={() => setActive(false)} disabled={busy} className="border-danger font-semibold text-danger">
                      {t("settings.staff.stopConfirm")}
                    </Button>
                    <Button variant="secondary" onClick={() => setConfirmStop(false)}>
                      {t("common.cancel")}
                    </Button>
                  </div>
                ) : (
                  <Button variant="secondary" onClick={() => setConfirmStop(true)} disabled={busy} className="text-danger">
                    {t("settings.staff.stop")}
                  </Button>
                )}
              </>
            ) : (
              <>
                <p className="text-sm text-muted">{t("settings.staff.stoppedHint")}</p>
                <Button variant="secondary" onClick={() => setActive(true)} disabled={busy}>
                  {t("settings.staff.reactivate")}
                </Button>
              </>
            )}
          </section>
        </div>
      )}
      {error && (
        <div className="mt-3">
          <Alert>{error}</Alert>
        </div>
      )}
    </Sheet>
  );
}

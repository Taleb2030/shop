"use client";

import { useEffect, useState } from "react";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { EmptyState, Hero, HeroChip, IconBadge, SectionTitle } from "@/components/design";
import { Icon } from "@/components/Icon";
import { CustomerPicker, type CustomerChoice } from "@/components/CustomerPicker";
import { Sheet } from "@/components/Sheet";
import { Alert, Button, Field, Loading, Screen, inputClass } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import { loadOpeningDebts, type OpeningDebt } from "@/lib/data";
import { formatDate, formatMoney, parseAmount, todayIso } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/useSession";

// الديون الافتتاحية (القسم 2.3): اسم الزبون إجباري، والمبلغ، والتاريخ الأصلي (اختياري، وإلا فتاريخ البدء)،
// وملاحظة. لا تُحسب ربحاً ولا تمس المخزون ولا الأرصدة.
// بعد البدء: «دين افتتاحي منسي» للمالك فقط، بتاريخ إضافته.

const EMPTY_CUSTOMER: CustomerChoice = { kind: "new", name: "", phone: "" };

export default function OpeningDebtsPage() {
  const { t, locale } = useI18n();
  const { session } = useSession("app");
  const [debts, setDebts] = useState<OpeningDebt[] | null>(null);
  const [version, setVersion] = useState(0);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<OpeningDebt | null>(null);

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    loadOpeningDebts()
      .then((d) => !cancelled && setDebts(d))
      .catch(() => !cancelled && setDebts([]));
    return () => {
      cancelled = true;
    };
  }, [session, version]);

  if (!session || !debts) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  const started = session.shop.started;
  const canAdd = can(session.staff, "add_opening_debt", { shopStarted: started });
  const canEdit = !started && can(session.staff, "edit_setup_product");
  const total = debts.reduce((s, d) => s + d.remaining, 0);

  function done() {
    setAdding(false);
    setEditing(null);
    setVersion((v) => v + 1);
  }

  return (
    <Screen>
      <AppHeader title={t("home.openingDebts")} />
      <p className="-mt-2 mb-4 text-sm text-muted">{started ? t("debts.afterStartHint") : t("debts.setupHint")}</p>

      <div className="flex flex-col gap-4">
        <Hero label={t("home.openingDebts")} value={formatMoney(total, t)}>
          <HeroChip>{t("debts.list", { count: debts.length })}</HeroChip>
        </Hero>

        {canAdd && (
          <Button onClick={() => setAdding(true)} className="flex items-center justify-center gap-2">
            <Icon name="users" className="size-5" />
            {t("debts.add")}
          </Button>
        )}

        {debts.length === 0 ? (
          <EmptyState icon="users" title={t("debts.none")} />
        ) : (
          <section className="flex flex-col gap-2">
            <SectionTitle>{t("debts.list", { count: debts.length })}</SectionTitle>
            <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
              {debts.map((d) => (
                <li key={d.id} className="flex items-center gap-3 px-4 py-3">
                  <IconBadge name="users" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{d.customer?.name}</p>
                    <p className="truncate text-xs text-muted">
                      {d.customer?.phone && (
                        <>
                          <bdi dir="ltr">{d.customer.phone}</bdi>
                          {" · "}
                        </>
                      )}
                      {d.opening_date_pending ? t("debts.dateAtStart") : formatDate(d.created_at, locale)}
                      {d.note && ` · ${d.note}`}
                    </p>
                  </div>
                  <span className="shrink-0 font-semibold tabular-nums">{formatMoney(d.remaining, t)}</span>
                  {canEdit && (
                    <button type="button" onClick={() => setEditing(d)} className="shrink-0 rounded-xl border border-border px-3 py-1.5 text-sm">
                      {t("common.edit")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {adding && <AddDebtSheet started={started} onClose={() => setAdding(false)} onSaved={done} />}
      {editing && <EditDebtSheet debt={editing} onClose={() => setEditing(null)} onSaved={done} />}
    </Screen>
  );
}

function AddDebtSheet({ started, onClose, onSaved }: { started: boolean; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [customer, setCustomer] = useState<CustomerChoice>(EMPTY_CUSTOMER);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const value = parseAmount(amount);
    if (!value) return setError(t("errors.invalid_amount"));
    if (customer.kind === "new" && !customer.name.trim()) return setError(t("errors.customer_name_required"));
    setBusy(true);
    try {
      const { error: rpcError } = await supabase().rpc("add_opening_debt", {
        p_customer_id: customer.kind === "existing" ? customer.customer.id : null,
        p_customer_name: customer.kind === "new" ? customer.name : null,
        p_customer_phone: customer.kind === "new" ? customer.phone : null,
        p_amount: value,
        p_original_date: !started && date ? date : null,
        p_note: note,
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
    <Sheet title={t("debts.add")} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <CustomerPicker value={customer} onChange={setCustomer} />
        <Field label={t("debts.amount")}>
          <input required dir="ltr" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputClass} />
        </Field>
        {!started && (
          <Field label={`${t("debts.originalDate")} (${t("common.optional")})`} hint={t("debts.originalDateHint")}>
            <input type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
          </Field>
        )}
        <Field label={`${t("common.note")} (${t("common.optional")})`}>
          <input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
        </Field>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" disabled={busy}>{busy ? t("common.saving") : t("common.save")}</Button>
      </form>
    </Sheet>
  );
}

function EditDebtSheet({ debt, onClose, onSaved }: { debt: OpeningDebt; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [amount, setAmount] = useState(String(debt.amount));
  const [date, setDate] = useState(debt.opening_date_pending ? "" : debt.created_at.slice(0, 10));
  const [note, setNote] = useState(debt.note ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function call(fn: string, args: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const { error: rpcError } = await supabase().rpc(fn, args);
      if (rpcError) return setError(errorMessage(rpcError, t));
      onSaved();
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={debt.customer?.name ?? t("home.openingDebts")} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const value = parseAmount(amount);
          if (!value) return setError(t("errors.invalid_amount"));
          void call("update_opening_debt", { p_debt_id: debt.id, p_amount: value, p_original_date: date || null, p_note: note });
        }}
        className="flex flex-col gap-4"
      >
        <Field label={t("debts.amount")}>
          <input dir="ltr" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputClass} />
        </Field>
        <Field label={`${t("debts.originalDate")} (${t("common.optional")})`} hint={t("debts.originalDateHint")}>
          <input type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
        </Field>
        <Field label={`${t("common.note")} (${t("common.optional")})`}>
          <input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
        </Field>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" disabled={busy}>{busy ? t("common.saving") : t("common.save")}</Button>
        {confirmDelete ? (
          <div className="flex flex-col gap-2 rounded-xl bg-danger-bg p-3">
            <p className="text-sm text-danger">{t("debts.confirmDelete")}</p>
            <div className="flex gap-2">
              <Button onClick={() => void call("delete_opening_debt", { p_debt_id: debt.id })} disabled={busy} className="flex-1 bg-danger! text-white!">
                {t("common.delete")}
              </Button>
              <Button variant="secondary" onClick={() => setConfirmDelete(false)}>{t("common.cancel")}</Button>
            </div>
          </div>
        ) : (
          <Button variant="ghost" onClick={() => setConfirmDelete(true)} className="text-danger!">
            {t("debts.delete")}
          </Button>
        )}
      </form>
    </Sheet>
  );
}

"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { AdminShell } from "@/components/AdminShell";
import { Alert, Card, Dialog, Field, Loading, StatusBadge, buttonClass, inputClass, type ShopStatus } from "@/components/ui";
import { errorKey, invoke, rpc } from "@/lib/api";
import { formatDate, formatDateTime, formatMoney, formatNumber, sinceText, untilText } from "@/lib/format";
import { whatsAppUrl } from "@/lib/whatsapp";
import { errorText, t } from "@/i18n/t";

// صفحة المحل (القسم 2.17): البيانات، والاشتراك والدفعات، والنشاط (أعداد فقط)، وأدوات الدعم، والحذف النهائي.

interface ShopData {
  id: string;
  name: string;
  login_code: string;
  owner_name: string;
  owner_phone: string;
  city: string | null;
  status: ShopStatus;
  trial_ends_at: string;
  paid_until: string | null;
  ends_at: string;
  monthly_price: number;
  suspended_reason: string | null;
  started_at: string | null;
  created_at: string;
  deletion_requested_at: string | null;
}
interface Payment {
  id: string;
  amount: number;
  method: string;
  months: number;
  paid_at: string;
  note: string | null;
}
interface StaffRow {
  id: string;
  display_name: string;
  role: "owner" | "employee";
  is_active: boolean;
  last_login_at: string | null;
  has_device: boolean;
  device_at: string | null;
  must_change_password: boolean;
  locked_until: string | null;
}
interface ShopDetails {
  shop: ShopData;
  payments: Payment[];
  activity: {
    sales_this_month: number;
    sales_last_month: number;
    active_staff: number;
    phones_in_stock: number;
    started: boolean;
    last_activity: string | null;
  };
  staff: StaffRow[];
}

const METHODS = ["cash", "bankily", "masrvi", "sedad", "other"] as const;
type DialogKind = "edit" | "payment" | "suspend" | "reset" | "delete" | null;

function ShopView() {
  const params = useSearchParams();
  const shopId = params.get("id") ?? "";
  const [data, setData] = useState<ShopDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!shopId) return;
    let cancelled = false;
    rpc<ShopDetails>("admin_shop", { p_shop_id: shopId })
      .then((x) => !cancelled && setData(x))
      .catch((err) => !cancelled && setError(errorText(errorKey(err))));
    return () => {
      cancelled = true;
    };
  }, [shopId, version]);

  const done = useCallback((message: string) => {
    setDialog(null);
    setNotice(message);
    setVersion((v) => v + 1);
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (err) {
      setError(errorText(errorKey(err)));
    } finally {
      setBusy(false);
    }
  }

  if (!shopId) return <Alert>{errorText("not_found")}</Alert>;
  if (!data) return error ? <Alert>{error}</Alert> : <Loading />;

  const { shop, payments, activity, staff } = data;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-bold">{shop.name}</h2>
        <StatusBadge status={shop.status} />
        <span dir="ltr" className="font-mono text-muted">{shop.login_code}</span>
        <Link href={`/log?shop=${shop.id}`} className="ms-auto text-sm text-muted underline">
          {t("shop.logLink")}
        </Link>
      </div>
      {error && <Alert>{error}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t("shop.data")} action={<button type="button" onClick={() => setDialog("edit")} className={buttonClass.small}>{t("common.edit")}</button>}>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">{t("shops.owner")}</dt>
            <dd>{shop.owner_name}</dd>
            <dt className="text-muted">{t("shop.phone")}</dt>
            <dd className="flex items-center gap-2">
              <span dir="ltr">{shop.owner_phone}</span>
              <a href={whatsAppUrl(shop.owner_phone)} target="_blank" rel="noopener noreferrer" className="text-success underline">
                {t("dashboard.whatsapp")}
              </a>
            </dd>
            <dt className="text-muted">{t("shops.city")}</dt>
            <dd>{shop.city ?? "—"}</dd>
            <dt className="text-muted">{t("shops.monthlyPrice")}</dt>
            <dd>{formatMoney(shop.monthly_price)}</dd>
            <dt className="text-muted">{t("shops.createdAt")}</dt>
            <dd>{formatDate(shop.created_at)}</dd>
          </dl>
        </Card>

        <Card title={t("shop.subscription")} action={<button type="button" onClick={() => setDialog("payment")} className={buttonClass.small}>{t("shop.recordPayment")}</button>}>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">{t("shops.endsAt")}</dt>
            <dd className="font-semibold">
              {formatDate(shop.ends_at)} <span className="font-normal text-muted">({untilText(shop.ends_at)})</span>
            </dd>
            <dt className="text-muted">{t("shops.trialEnds")}</dt>
            <dd>{formatDate(shop.trial_ends_at)}</dd>
            <dt className="text-muted">{t("shops.paidUntil")}</dt>
            <dd>{formatDate(shop.paid_until)}</dd>
            {shop.status === "suspended" && (
              <>
                <dt className="text-muted">{t("shop.suspendedReason")}</dt>
                <dd>{shop.suspended_reason}</dd>
              </>
            )}
          </dl>
          <h3 className="mb-1 mt-4 text-sm font-semibold">{t("shop.payments")}</h3>
          {payments.length === 0 ? (
            <p className="text-sm text-muted">{t("shop.noPayments")}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border text-sm">
              {payments.map((p) => (
                <li key={p.id} className="flex justify-between gap-3 py-1.5">
                  <span>
                    {formatDate(p.paid_at)} · {t("shop.months", { count: p.months })} · {t(`methods.${p.method}`)}
                    {p.note && <span className="text-muted"> · {p.note}</span>}
                  </span>
                  <span className="font-medium">{formatMoney(p.amount)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={t("shop.activity")}>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">{t("shop.salesThisMonth")}</dt>
            <dd>{formatNumber(Number(activity.sales_this_month))}</dd>
            <dt className="text-muted">{t("shop.salesLastMonth")}</dt>
            <dd>{formatNumber(Number(activity.sales_last_month))}</dd>
            <dt className="text-muted">{t("shop.activeStaff")}</dt>
            <dd>{formatNumber(Number(activity.active_staff))}</dd>
            <dt className="text-muted">{t("shop.phonesInStock")}</dt>
            <dd>{formatNumber(Number(activity.phones_in_stock))}</dd>
            <dt className="text-muted">{t("shop.mode")}</dt>
            <dd>{activity.started ? t("shop.started", { date: formatDate(shop.started_at) }) : t("shops.setupMode")}</dd>
            <dt className="text-muted">{t("shops.lastActivity")}</dt>
            <dd>{sinceText(activity.last_activity)}</dd>
          </dl>
          <p className="mt-3 text-xs text-muted">{t("shop.privacyHint")}</p>
        </Card>

        <Card title={t("shop.support")}>
          <h3 className="mb-1 text-sm font-semibold">{t("shop.devices")}</h3>
          <p className="mb-2 text-xs text-muted">{t("shop.devicesHint")}</p>
          <ul className="mb-4 flex flex-col divide-y divide-border text-sm">
            {staff.map((s) => (
              <li key={s.id} className={`flex items-center justify-between gap-3 py-2 ${s.is_active ? "" : "opacity-60"}`}>
                <span className="min-w-0">
                  <span className="block font-medium">
                    {s.display_name} <span className="text-xs text-muted">({t(`roles.${s.role}`)}{s.is_active ? "" : ` · ${t("shop.stopped")}`})</span>
                  </span>
                  <span className="block text-xs text-muted">
                    {s.has_device ? t("shop.deviceSince", { date: formatDateTime(s.device_at) }) : t("shop.noDevice")}
                    {s.locked_until && ` · ${t("shop.lockedUntil", { date: formatDateTime(s.locked_until) })}`}
                  </span>
                </span>
                <button
                  type="button"
                  disabled={busy || (!s.has_device && !s.locked_until)}
                  onClick={() =>
                    void run(async () => {
                      await rpc("admin_release_device", { p_staff_id: s.id });
                      done(t("shop.deviceReleased", { name: s.display_name }));
                    })
                  }
                  className={`${buttonClass.small} shrink-0`}
                >
                  {t("shop.releaseDevice")}
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setDialog("reset")} className={buttonClass.secondary}>
              {t("shop.resetOwner")}
            </button>
            {shop.status === "suspended" ? (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await rpc("admin_reactivate_shop", { p_shop_id: shop.id });
                    done(t("shop.reactivated"));
                  })
                }
                className={buttonClass.secondary}
              >
                {t("shop.reactivate")}
              </button>
            ) : (
              <button type="button" onClick={() => setDialog("suspend")} className={buttonClass.danger}>
                {t("shop.suspend")}
              </button>
            )}
          </div>
        </Card>
      </div>

      <Card title={t("shop.deletion")}>
        {!shop.deletion_requested_at ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted">{t("shop.deletionHint")}</p>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await rpc("admin_set_deletion_request", { p_shop_id: shop.id, p_requested: true });
                  done(t("shop.deletionRecorded"));
                })
              }
              className={buttonClass.secondary}
            >
              {t("shop.recordDeletionRequest")}
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <Alert tone="warning">{t("shop.deletionRequestedOn", { date: formatDate(shop.deletion_requested_at) })}</Alert>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setDialog("delete")} className={buttonClass.danger}>
                {t("shop.deleteForever")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await rpc("admin_set_deletion_request", { p_shop_id: shop.id, p_requested: false });
                    done(t("shop.deletionCancelled"));
                  })
                }
                className={buttonClass.secondary}
              >
                {t("shop.cancelDeletionRequest")}
              </button>
            </div>
          </div>
        )}
      </Card>

      {dialog === "edit" && <EditDialog shop={shop} onClose={() => setDialog(null)} onDone={() => done(t("common.saved"))} />}
      {dialog === "payment" && <PaymentDialog shop={shop} onClose={() => setDialog(null)} onDone={done} />}
      {dialog === "suspend" && <SuspendDialog shop={shop} onClose={() => setDialog(null)} onDone={() => done(t("shop.suspended"))} />}
      {dialog === "reset" && <ResetDialog shop={shop} onClose={() => setDialog(null)} onDone={() => done(t("shop.resetDone"))} />}
      {dialog === "delete" && <DeleteDialog shop={shop} onClose={() => setDialog(null)} />}
    </div>
  );
}

function useSubmit(onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      onDone();
    } catch (err) {
      setError(errorText(errorKey(err)));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, submit };
}

function EditDialog({ shop, onClose, onDone }: { shop: ShopData; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({
    name: shop.name,
    owner_name: shop.owner_name,
    owner_phone: shop.owner_phone,
    city: shop.city ?? "",
    monthly_price: String(shop.monthly_price),
  });
  const { busy, error, setError, submit } = useSubmit(onDone);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <Dialog title={t("shop.editTitle")} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!/^\d+$/.test(f.monthly_price.trim())) return setError(errorText("invalid_monthly_price"));
          void submit(() =>
            rpc("admin_update_shop", {
              p_shop_id: shop.id,
              p_name: f.name,
              p_owner_name: f.owner_name,
              p_owner_phone: f.owner_phone,
              p_city: f.city,
              p_monthly_price: Number(f.monthly_price.trim()),
            }),
          );
        }}
        className="flex flex-col gap-3"
      >
        <Field label={t("createShop.name")}>
          <input required value={f.name} onChange={set("name")} className={inputClass} />
        </Field>
        <Field label={t("createShop.ownerName")}>
          <input required value={f.owner_name} onChange={set("owner_name")} className={inputClass} />
        </Field>
        <Field label={t("createShop.ownerPhone")} hint={t("createShop.ownerPhoneHint")}>
          <input required dir="ltr" inputMode="numeric" value={f.owner_phone} onChange={set("owner_phone")} className={inputClass} />
        </Field>
        <Field label={t("createShop.city")} optional>
          <input value={f.city} onChange={set("city")} className={inputClass} />
        </Field>
        <Field label={t("createShop.monthlyPrice")}>
          <input required dir="ltr" inputMode="numeric" value={f.monthly_price} onChange={set("monthly_price")} className={inputClass} />
        </Field>
        <p className="text-xs text-muted">{t("shop.loginCodeFixed", { code: shop.login_code })}</p>
        {error && <Alert>{error}</Alert>}
        <button type="submit" disabled={busy} className={buttonClass.primary}>
          {busy ? t("common.saving") : t("common.save")}
        </button>
      </form>
    </Dialog>
  );
}

/** الأشهر تبدأ من آخر تاريخ نهاية إن لم يأتِ بعد، وإلا فمن اليوم (11.13). نفس قاعدة قاعدة البيانات، للعرض فقط. */
function newEnd(endsAt: string, months: number): Date {
  const base = new Date(Math.max(Date.now(), new Date(endsAt).getTime()));
  base.setUTCMonth(base.getUTCMonth() + months);
  return base;
}

function PaymentDialog({ shop, onClose, onDone }: { shop: ShopData; onClose: () => void; onDone: (message: string) => void }) {
  const [months, setMonths] = useState("1");
  const [amount, setAmount] = useState(String(shop.monthly_price));
  const [amountEdited, setAmountEdited] = useState(false);
  const [method, setMethod] = useState<(typeof METHODS)[number]>("cash");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const m = /^\d+$/.test(months) ? Number(months) : 0;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (m < 1 || m > 36) return setError(errorText("invalid_months"));
    if (!/^\d+$/.test(amount.trim()) || Number(amount) <= 0) return setError(errorText("invalid_amount"));
    setBusy(true);
    setError(null);
    try {
      const r = await rpc<{ paid_until: string }>("admin_record_payment", {
        p_shop_id: shop.id,
        p_amount: Number(amount.trim()),
        p_months: m,
        p_method: method,
        p_note: note || null,
      });
      onDone(t("shop.paymentSaved", { date: formatDate(r.paid_until) }));
    } catch (err) {
      setError(errorText(errorKey(err)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={t("shop.recordPayment")} onClose={onClose}>
      <form onSubmit={save} className="flex flex-col gap-3">
        <Field label={t("shop.monthsLabel")}>
          <input
            required
            dir="ltr"
            inputMode="numeric"
            value={months}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, "");
              setMonths(v);
              if (!amountEdited && v) setAmount(String(shop.monthly_price * Number(v)));
            }}
            className={inputClass}
          />
        </Field>
        <Field label={t("shop.amount")} hint={t("shop.amountHint", { price: formatMoney(shop.monthly_price) })}>
          <input
            required
            dir="ltr"
            inputMode="numeric"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value.replace(/\D/g, ""));
              setAmountEdited(true);
            }}
            className={inputClass}
          />
        </Field>
        <Field label={t("shop.method")}>
          <select value={method} onChange={(e) => setMethod(e.target.value as (typeof METHODS)[number])} className={inputClass}>
            {METHODS.map((x) => (
              <option key={x} value={x}>
                {t(`methods.${x}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("shop.note")} optional>
          <input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
        </Field>
        {m >= 1 && (
          <Alert tone="success">
            {t("shop.newEnd", { date: formatDate(newEnd(shop.ends_at, m).toISOString()) })}
          </Alert>
        )}
        {shop.status === "suspended" && <Alert tone="warning">{t("shop.paymentWhileSuspended")}</Alert>}
        {error && <Alert>{error}</Alert>}
        <button type="submit" disabled={busy} className={buttonClass.primary}>
          {busy ? t("common.saving") : t("shop.savePayment")}
        </button>
      </form>
    </Dialog>
  );
}

function SuspendDialog({ shop, onClose, onDone }: { shop: ShopData; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const { busy, error, setError, submit } = useSubmit(onDone);
  return (
    <Dialog title={t("shop.suspendTitle", { name: shop.name })} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!reason.trim()) return setError(errorText("reason_required"));
          void submit(() => rpc("admin_suspend_shop", { p_shop_id: shop.id, p_reason: reason }));
        }}
        className="flex flex-col gap-3"
      >
        <p className="text-sm text-muted">{t("shop.suspendHint")}</p>
        <Field label={t("shop.reason")}>
          <input required value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass} />
        </Field>
        {error && <Alert>{error}</Alert>}
        <button type="submit" disabled={busy} className={buttonClass.danger}>
          {t("shop.suspend")}
        </button>
      </form>
    </Dialog>
  );
}

function ResetDialog({ shop, onClose, onDone }: { shop: ShopData; onClose: () => void; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const { busy, error, setError, submit } = useSubmit(onDone);
  return (
    <Dialog title={t("shop.resetOwner")} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (password.length < 6) return setError(errorText("password_too_short"));
          void submit(() => invoke("admin-reset-owner-password", { shop_id: shop.id, temp_password: password }));
        }}
        className="flex flex-col gap-3"
      >
        <p className="text-sm text-muted">{t("shop.resetHint", { name: shop.owner_name })}</p>
        <Field label={t("createShop.tempPassword")} hint={t("createShop.tempPasswordHint")}>
          <input required dir="ltr" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} />
        </Field>
        {error && <Alert>{error}</Alert>}
        <button type="submit" disabled={busy} className={buttonClass.primary}>
          {busy ? t("common.saving") : t("shop.resetConfirm")}
        </button>
      </form>
    </Dialog>
  );
}

function DeleteDialog({ shop, onClose }: { shop: ShopData; onClose: () => void }) {
  const router = useRouter();
  const [hasExport, setHasExport] = useState(false);
  const [code, setCode] = useState("");
  const { busy, error, submit } = useSubmit(() => router.replace("/shops"));
  const ready = hasExport && code.trim().toLowerCase() === shop.login_code;
  return (
    <Dialog title={t("shop.deleteTitle", { name: shop.name })} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready) return;
          void submit(() => invoke("admin-delete-shop", { shop_id: shop.id, login_code: code, owner_has_export: hasExport }));
        }}
        className="flex flex-col gap-3"
      >
        <Alert>{t("shop.deleteWarning")}</Alert>
        <label className="flex items-start gap-3 rounded-lg border border-border p-3 text-sm">
          <input type="checkbox" checked={hasExport} onChange={(e) => setHasExport(e.target.checked)} className="mt-0.5 size-5 shrink-0" />
          {t("shop.ownerHasExport")}
        </label>
        <Field label={t("shop.typeCode", { code: shop.login_code })}>
          <input dir="ltr" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} className={`${inputClass} font-mono`} />
        </Field>
        {error && <Alert>{error}</Alert>}
        <button type="submit" disabled={busy || !ready} className={buttonClass.danger}>
          {busy ? t("shop.deleting") : t("shop.deleteForever")}
        </button>
      </form>
    </Dialog>
  );
}

export default function ShopPage() {
  return (
    <AdminShell title={t("shop.title")} action={<Link href="/shops" className="text-sm text-muted underline">{t("shop.backToList")}</Link>}>
      <Suspense fallback={<Loading />}>
        <ShopView />
      </Suspense>
    </AdminShell>
  );
}

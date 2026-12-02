"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { AdminShell } from "@/components/AdminShell";
import { Alert, Loading } from "@/components/ui";
import { errorKey, rpc } from "@/lib/api";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { errorText, t } from "@/i18n/t";

// سجل العمليات (القسم 2.17): كل عملية في اللوحة: من، وماذا، ومتى، وعلى أي محل.

interface Entry {
  id: string;
  created_at: string;
  action: string;
  shop_id: string | null;
  shop_name: string | null;
  shop_deleted: boolean;
  admin_email: string | null;
  details: Record<string, unknown>;
}

type D = Record<string, unknown>;
const model = (d: D) => [d.brand, d.name, d.storage].filter(Boolean).join(" ");

/** ملخص قصير لما تغيّر. */
function describe(e: Entry): string {
  const d = e.details ?? {};
  switch (e.action) {
    case "create_shop":
      return t("log.d.createShop", { code: String(d.login_code ?? ""), price: formatMoney(Number(d.monthly_price)), days: String(d.trial_days ?? "") });
    case "record_payment":
      return t("log.d.payment", {
        amount: formatMoney(Number(d.amount)),
        months: String(d.months),
        method: t(`methods.${d.method}`),
        date: formatDate(String(d.ends_after)),
      });
    case "suspend_shop":
      return t("log.d.reason", { reason: String(d.reason ?? "") });
    case "release_device":
    case "reset_owner_password":
      return String(d.staff_name ?? "");
    case "update_shop":
    case "update_settings": {
      const before = (d.before ?? {}) as D;
      const after = (d.after ?? {}) as D;
      return Object.keys(after)
        .filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
        .map((k) => `${t(`log.fields.${k}`)}: ${before[k] ?? "—"} ← ${after[k] ?? "—"}`)
        .join(" · ");
    }
    case "edit_model":
      return `${model((d.before ?? {}) as D)} ← ${model((d.after ?? {}) as D)}`;
    case "add_model":
    case "promote_model":
    case "hide_model":
    case "show_model":
      return model(d);
    case "delete_shop":
      return t("log.d.deleted", { code: String(d.login_code ?? ""), users: String(d.users ?? 0) });
    default:
      return "";
  }
}

function LogList() {
  const params = useSearchParams();
  const shopId = params.get("shop");
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    rpc<Entry[]>("admin_audit", { p_shop_id: shopId, p_limit: 500 })
      .then((x) => !cancelled && setEntries(x ?? []))
      .catch((err) => !cancelled && setError(errorText(errorKey(err))));
    return () => {
      cancelled = true;
    };
  }, [shopId]);

  if (error) return <Alert>{error}</Alert>;
  if (!entries) return <Loading />;

  return (
    <>
      {shopId && (
        <p className="mb-3 text-sm">
          {t("log.filtered", { name: entries[0]?.shop_name ?? "" })} ·{" "}
          <Link href="/log" className="underline">
            {t("log.showAll")}
          </Link>
        </p>
      )}
      {entries.length === 0 ? (
        <p className="text-muted">{t("log.empty")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
          {entries.map((e) => (
            <li key={e.id} className="flex flex-col gap-0.5 px-4 py-3 text-sm sm:flex-row sm:items-start sm:gap-4">
              <span className="shrink-0 text-muted sm:w-40">{formatDateTime(e.created_at)}</span>
              <span className="min-w-0 flex-1">
                <span className="font-medium">{t(`log.actions.${e.action}`)}</span>
                {e.shop_name && (
                  <>
                    {" · "}
                    {e.shop_id && !e.shop_deleted ? (
                      <Link href={`/shops/view?id=${e.shop_id}`} className="underline">
                        {e.shop_name}
                      </Link>
                    ) : (
                      <span>
                        {e.shop_name} <span className="text-muted">({t("log.deletedShop")})</span>
                      </span>
                    )}
                  </>
                )}
                {describe(e) && <span className="block text-muted">{describe(e)}</span>}
              </span>
              <span dir="ltr" className="shrink-0 text-xs text-muted">{e.admin_email ?? "—"}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export default function LogPage() {
  return (
    <AdminShell title={t("log.title")}>
      <Suspense fallback={<Loading />}>
        <LogList />
      </Suspense>
    </AdminShell>
  );
}

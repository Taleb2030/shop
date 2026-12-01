"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { can } from "@phone-shops/core";
import { AppHeader } from "@/components/AppHeader";
import { SettingsList, type ListItem } from "@/components/SettingsList";
import { Alert, Loading, Screen } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import { loadBalances, loadPaymentMethods, type Balance, type PaymentMethod } from "@/lib/data";
import { formatMoney } from "@/lib/format";
import { useSession } from "@/lib/useSession";

// طرق الدفع (القسم 2.8، 11.12): إخفاء وإظهار، وإعادة تسمية، وإضافة طريقة مالية، وترتيب.
// «دين» و«هاتف مقابل» تُخفيان. «خصم من السلفة» و«رصيد الزبون» تلقائيتان ولا تُخفيان.
// طريقة فيها رصيد تُخفى مع تحذير، ويبقى رصيدها في الأرصدة والمطابقة.

const AUTOMATIC = new Set(["loan_offset", "customer_credit"]);

export default function PaymentMethodsPage() {
  const router = useRouter();
  const { t } = useI18n();
  const { session } = useSession("app");
  const [methods, setMethods] = useState<PaymentMethod[] | null>(null);
  const [balances, setBalances] = useState<Record<string, Balance>>({});
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (session && !can(session.staff, "manage_settings")) router.replace("/settings");
  }, [session, router]);

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    Promise.all([loadPaymentMethods(), session.shop.started ? loadBalances() : Promise.resolve([])])
      .then(([m, b]) => {
        if (cancelled) return;
        setMethods(m);
        setBalances(Object.fromEntries(b.map((x) => [x.payment_method_id, x])));
      })
      .catch((err) => !cancelled && setError(errorMessage(err, t)));
    return () => {
      cancelled = true;
    };
  }, [session, version, t]);

  if (!session || (!methods && !error)) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  const kindLabel = (kind?: string) =>
    kind === "cash" ? t("settings.methods.kinds.cash") : kind === "app" ? t("settings.methods.kinds.app") : t("settings.methods.kinds.system");

  return (
    <Screen>
      <AppHeader title={t("settings.methods.title")} back="/settings" />
      <p className="-mt-3 mb-4 text-sm text-muted">{t("settings.methods.explain")}</p>
      {error && <Alert>{error}</Alert>}
      {methods && (
        <SettingsList
          shopId={session.shop.id}
          table="payment_methods"
          group="paymentMethods"
          items={methods as ListItem[]}
          badge={(item) => kindLabel(item.kind)}
          locked={(item) => (AUTOMATIC.has(item.kind ?? "") ? t("settings.methods.automatic") : null)}
          hideWarning={(item) => {
            const b = balances[item.id]?.expected ?? 0;
            return b !== 0 ? t("settings.methods.hideWithBalance", { amount: formatMoney(b, t) }) : null;
          }}
          addKinds={[
            { value: "cash", label: t("settings.methods.kinds.cash") },
            { value: "app", label: t("settings.methods.kinds.app") },
          ]}
          onChanged={() => setVersion((v) => v + 1)}
        />
      )}
    </Screen>
  );
}

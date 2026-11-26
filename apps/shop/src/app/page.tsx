"use client";

import { Alert, Button, Loading, Screen } from "@/components/ui";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { useI18n } from "@/i18n/I18nProvider";
import { useSession } from "@/lib/useSession";

// صفحة مؤقتة بعد الدخول (المرحلة 3). الرئيسية الحقيقية والشاشات في المراحل القادمة.
export default function Home() {
  const { t } = useI18n();
  const { session, logout } = useSession("/");

  if (!session) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  return (
    <Screen>
      <LanguageSwitcher signedIn />
      <p className="mt-6 text-muted">{session.shop.name}</p>
      <h1 className="mt-1 text-2xl font-bold">{t("home.welcome", { name: session.staff.display_name })}</h1>
      <p className="mt-1 text-sm text-muted">{t(`roles.${session.staff.role}`)}</p>

      <div className="mt-6 flex flex-col gap-3">
        {!session.shop.started && <Alert tone="info">{t("home.setupMode")}</Alert>}
        <p className="text-muted">{t("home.comingSoon")}</p>
      </div>

      <Button variant="secondary" onClick={() => void logout()} className="mt-8">
        {t("common.signOut")}
      </Button>
    </Screen>
  );
}

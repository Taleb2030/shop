"use client";

import { DailyOps, MenuLists } from "@/components/AppMenu";
import { AppHeader } from "@/components/AppHeader";
import { Icon } from "@/components/Icon";
import { Button, Loading, Screen } from "@/components/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { useOutbox } from "@/lib/offline";
import { useMenuCounts } from "@/lib/useCounts";
import { useSession } from "@/lib/useSession";

// «المزيد» من الشريط السفلي (المرحلة 12): كل أقسام التطبيق في مكان واحد.
export default function MorePage() {
  const { t } = useI18n();
  const { session, logout } = useSession("app");
  const counts = useMenuCounts(session);
  const outbox = useOutbox();

  if (!session) {
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  }

  return (
    <Screen>
      <AppHeader title={t("nav.more")} />
      <div className="flex flex-col gap-5">
        <section className="flex flex-col gap-2">
          <h2 className="px-1 text-xs font-medium tracking-wide text-muted">{t("home.sectionDaily")}</h2>
          <DailyOps session={session} counts={counts} />
        </section>
        <MenuLists session={session} counts={counts} outboxCount={outbox.length} />
      </div>
      <Button variant="ghost" onClick={() => void logout()} className="mt-6 flex items-center justify-center gap-2">
        <Icon name="logout" className="size-5" />
        {t("common.signOut")}
      </Button>
    </Screen>
  );
}

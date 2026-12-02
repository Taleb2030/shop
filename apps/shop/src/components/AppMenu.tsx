"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { can } from "@phone-shops/core";
import { useI18n } from "@/i18n/I18nProvider";
import type { SessionInfo } from "@/lib/session";
import { Icon, type IconName } from "./Icon";

// قوائم التطبيق بتصميم سكولكا (المرحلة 12): «العمليات اليومية» أزرار كبيرة بأيقونات،
// والبضاعة والإدارة قوائم مرتبة. تستعملها الرئيسية وصفحة «المزيد».

export interface MenuCounts {
  phones: number;
  accessories: number;
  debts: number;
  debtsTotal: string;
}

/** زر كبير في «العمليات اليومية». primary: بعرض الشاشة وبلون الهوية. */
export function OpTile({ href, icon, title, hint, primary }: { href: string; icon: IconName; title: string; hint?: string; primary?: boolean }) {
  if (primary) {
    return (
      <Link href={href} className="col-span-2 flex min-h-18 items-center gap-3 rounded-2xl bg-primary px-4 py-3 text-on-primary active:opacity-80">
        <span className="flex size-11 items-center justify-center rounded-xl bg-gold-bright text-on-gold">
          <Icon name={icon} />
        </span>
        <span className="min-w-0">
          <span className="block text-lg font-bold">{title}</span>
          {hint && <span className="block text-sm opacity-85">{hint}</span>}
        </span>
      </Link>
    );
  }
  return (
    <Link href={href} className="flex min-h-24 flex-col gap-2 rounded-2xl border border-border bg-surface p-3.5 active:opacity-70">
      <span className="flex size-10 items-center justify-center rounded-xl bg-surface-2 text-accent">
        <Icon name={icon} />
      </span>
      <span className="font-semibold">{title}</span>
      {hint && <span className="-mt-2 text-xs text-muted">{hint}</span>}
    </Link>
  );
}

/** سطر في قائمة: أيقونة، وعنوان، وتفصيل اختياري، وشارة أو سهم. */
export function MenuRow({ href, icon, title, hint, badge }: { href: string; icon: IconName; title: string; hint?: string; badge?: string }) {
  return (
    <Link href={href} className="flex min-h-14 items-center gap-3 px-4 py-3 active:bg-surface-2">
      <Icon name={icon} className="size-6 text-accent" />
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{title}</span>
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </span>
      {badge ? (
        <span className="shrink-0 rounded-full bg-gold-bg px-2.5 py-0.5 text-xs font-semibold text-gold">{badge}</span>
      ) : (
        <Icon name="chevron" className="size-5 text-muted ltr:rotate-180" />
      )}
    </Link>
  );
}

export function MenuSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="px-1 text-xs font-medium tracking-wide text-muted">{title}</h2>
      <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">{children}</div>
    </section>
  );
}

/** العمليات اليومية حسب الصلاحية والوضع (الإعداد أو بعد البدء). */
export function DailyOps({ session, counts }: { session: SessionInfo; counts: MenuCounts | null }) {
  const { t } = useI18n();
  const staff = session.staff;
  const started = session.shop.started;

  if (!started) {
    return (
      <div className="grid grid-cols-2 gap-2.5">
        {can(staff, "start_shop") && <OpTile href="/start" icon="play" title={t("home.startWorking")} hint={t("home.startHint")} primary />}
        {can(staff, "receive_stock") && (
          <OpTile
            href="/stock/phones/new"
            icon="phone"
            title={t("home.enterPhones")}
            hint={counts ? t("home.phonesCount", { count: counts.phones }) : undefined}
          />
        )}
        {can(staff, "receive_stock") && (
          <OpTile
            href="/stock/accessories/new"
            icon="cable"
            title={t("home.enterAccessories")}
            hint={counts ? t("home.accessoriesCount", { count: counts.accessories }) : undefined}
          />
        )}
        <OpTile
          href="/debts/opening"
          icon="users"
          title={t("home.openingDebts")}
          hint={counts ? t("home.debtsCount", { count: counts.debts, total: counts.debtsTotal }) : undefined}
        />
        <OpTile href="/stock" icon="box" title={t("home.stock")} />
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-2.5">
      {can(staff, "sell") && <OpTile href="/sales/new" icon="sale" title={t("home.newSale")} hint={t("home.newSaleHint")} primary />}
      <OpTile href="/debts" icon="debt" title={t("debts.title")} />
      {can(staff, "record_expense") && <OpTile href="/money/expense" icon="expense" title={t("money.actions.expense")} />}
      {can(staff, "record_service") && <OpTile href="/money/service" icon="service" title={t("money.actions.service")} />}
      <OpTile href="/sales" icon="receipt" title={t("sales.title")} />
    </div>
  );
}

/** البضاعة والإدارة: نفس القوائم في الرئيسية وفي «المزيد». */
export function MenuLists({ session, counts, outboxCount }: { session: SessionInfo; counts: MenuCounts | null; outboxCount: number }) {
  const { t } = useI18n();
  const staff = session.staff;
  const started = session.shop.started;
  const canOpeningDebt = can(staff, "add_opening_debt", { shopStarted: started });

  return (
    <div className="flex flex-col gap-5">
      {started && (
        <MenuSection title={t("home.sectionStock")}>
          <MenuRow
            href="/stock"
            icon="box"
            title={t("home.stock")}
            hint={counts ? `${t("home.phonesCount", { count: counts.phones })} · ${t("home.accessoriesCount", { count: counts.accessories })}` : undefined}
          />
          {can(staff, "receive_stock") && <MenuRow href="/stock/phones/new" icon="phone" title={t("home.receivePhones")} />}
          {can(staff, "receive_stock") && <MenuRow href="/stock/accessories/new" icon="cable" title={t("home.receiveAccessories")} />}
          {can(staff, "buy_used") && <MenuRow href="/stock/buy-used" icon="used" title={t("buyUsed.title")} />}
          {can(staff, "stock_count") && <MenuRow href="/stock/count" icon="count" title={t("count.title")} />}
        </MenuSection>
      )}

      <MenuSection title={t("home.sectionManage")}>
        {started && can(staff, "view_reports") && <MenuRow href="/profits" icon="chart" title={t("profits.title")} />}
        {started && <MenuRow href="/money" icon="money" title={t("money.title")} hint={t("home.moneyHint")} />}
        {started && can(staff, "view_audit_lists") && <MenuRow href="/records" icon="log" title={t("records.title")} />}
        {started && canOpeningDebt && (
          <MenuRow
            href="/debts/opening"
            icon="users"
            title={t("home.openingDebts")}
            badge={counts && counts.debts > 0 ? `${counts.debts} · ${counts.debtsTotal}` : undefined}
          />
        )}
        {outboxCount > 0 && <MenuRow href="/outbox" icon="upload" title={t("offline.outboxTitle")} badge={String(outboxCount)} />}
        <MenuRow href="/settings" icon="gear" title={t("settings.title")} />
      </MenuSection>
    </div>
  );
}

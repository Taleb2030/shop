"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

// قطع تصميم سكولكا المشتركة (القسم 11.15، 11.16): نفس الشكل في كل الصفحات.

/** بطاقة: إطار وخلفية وحواف مستديرة. */
export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-border bg-surface p-4 ${className}`}>{children}</section>;
}

/** عنوان قسم صغير فوق مجموعة. */
export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 px-1">
      <h2 className="text-xs font-medium tracking-wide text-muted">{children}</h2>
      {action}
    </div>
  );
}

type Tone = "ok" | "warn" | "danger" | "muted" | "gold";
const TONE: Record<Tone, string> = {
  ok: "bg-info-bg text-info",
  warn: "bg-warning-bg text-warning",
  danger: "bg-danger-bg text-danger",
  muted: "bg-surface-2 text-muted",
  gold: "bg-gold-bg text-gold",
};

/** شارة حالة صغيرة (لون + نص، لا لون وحده). */
export function Pill({ tone = "muted", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[tone]}`}>{children}</span>;
}

/** البطاقة الخضراء للرقم الأهم في الصفحة (كالربح الصافي في الرئيسية). */
export function Hero({ label, value, negative, children, href }: { label: ReactNode; value: ReactNode; negative?: boolean; children?: ReactNode; href?: string }) {
  const body = (
    <>
      <span aria-hidden className="pointer-events-none absolute -bottom-16 -start-10 h-28 w-52 rounded-[50%] border-[6px] border-gold-bright opacity-35" />
      <span className="text-sm opacity-85">{label}</span>
      <span className={`text-4xl font-bold tabular-nums ${negative ? "text-[#ffd2cc]" : ""}`}>{value}</span>
      {children && <span className="relative flex flex-wrap gap-1.5 text-xs tabular-nums">{children}</span>}
    </>
  );
  const cls =
    "relative flex flex-col gap-2 overflow-hidden rounded-3xl bg-[radial-gradient(120%_140%_at_85%_0%,var(--primary-2)_0%,var(--primary)_55%,#073d1b_100%)] p-4 text-on-primary";
  return href ? (
    <Link href={href} className={cls}>
      {body}
    </Link>
  ) : (
    <section className={cls}>{body}</section>
  );
}

export function HeroChip({ children, gold }: { children: ReactNode; gold?: boolean }) {
  return <span className={`rounded-full px-2.5 py-0.5 ${gold ? "bg-gold-bright font-semibold text-on-gold" : "bg-white/15"}`}>{children}</span>;
}

/** سطر «عنوان ← قيمة». strong: سطر مجموع مميز. */
export function KV({ label, value, strong, tone }: { label: ReactNode; value: ReactNode; strong?: boolean; tone?: "danger" | "ok" }) {
  return (
    <div className={`flex items-center justify-between gap-3 ${strong ? "-mx-2 my-1 rounded-xl bg-surface-2 px-2 py-2 text-base font-semibold" : "py-1.5 text-sm"}`}>
      <span className={strong ? "" : "text-muted"}>{label}</span>
      <span className={`tabular-nums ${tone === "danger" ? "text-danger" : tone === "ok" ? "text-info" : ""}`}>{value}</span>
    </div>
  );
}

/** لا بيانات بعد: أيقونة وجملة، وفعل اختياري. */
export function EmptyState({ icon, title, hint, action }: { icon: IconName; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border px-6 py-10 text-center">
      <span className="flex size-12 items-center justify-center rounded-2xl bg-surface-2 text-accent">
        <Icon name={icon} />
      </span>
      <p className="font-semibold">{title}</p>
      {hint && <p className="max-w-xs text-sm text-muted">{hint}</p>}
      {action}
    </div>
  );
}

/**
 * شريط ثابت أسفل الشاشة لزر الحفظ (والمجموع إن وُجد)، كشاشة البيع.
 * يخفي الشريط السفلي للتنقل أثناءه (globals.css).
 */
export function StickyBar({ children }: { children: ReactNode }) {
  return (
    <>
      <div className="h-24" aria-hidden />
      <div data-sticky-bar className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto flex max-w-md items-center gap-3 px-4 pt-3">{children}</div>
      </div>
    </>
  );
}

/** مجموع في الشريط الثابت. */
export function StickyTotal({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0 flex-1">
      <span className="block text-xs text-muted">{label}</span>
      <span className="block truncate text-xl font-bold tabular-nums">{value}</span>
    </div>
  );
}

/** أيقونة في مربع ملون صغير (لسطور القوائم والبطاقات). */
export function IconBadge({ name, tone = "brand" }: { name: IconName; tone?: "brand" | "danger" | "gold" | "muted" }) {
  const c =
    tone === "danger" ? "bg-danger-bg text-danger" : tone === "gold" ? "bg-gold-bg text-gold" : tone === "muted" ? "bg-surface-2 text-muted" : "bg-surface-2 text-accent";
  return (
    <span className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${c}`}>
      <Icon name={name} className="size-5" />
    </span>
  );
}

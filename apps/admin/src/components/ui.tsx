"use client";

import { useEffect, type ReactNode } from "react";
import { t } from "@/i18n/t";

// عناصر مشتركة للوحة Mauri-Alpha.

export const inputClass = "min-h-11 w-full rounded-lg border border-border bg-background px-3";
export const buttonClass = {
  primary: "min-h-11 rounded-lg bg-foreground px-4 font-medium text-background disabled:opacity-50",
  secondary: "min-h-11 rounded-lg border border-border px-4 disabled:opacity-50",
  danger: "min-h-11 rounded-lg border border-danger px-4 font-medium text-danger disabled:opacity-50",
  small: "min-h-9 rounded-lg border border-border px-3 text-sm disabled:opacity-50",
};

export type ShopStatus = "trial" | "active" | "expired" | "suspended";

const STATUS_STYLE: Record<ShopStatus, string> = {
  active: "bg-success-bg text-success",
  trial: "bg-warning-bg text-warning",
  expired: "bg-danger-bg text-danger",
  suspended: "bg-surface text-muted border border-border",
};

export function StatusBadge({ status }: { status: ShopStatus }) {
  return <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${STATUS_STYLE[status]}`}>{t(`status.${status}`)}</span>;
}

export function Field({ label, hint, optional, children }: { label: string; hint?: string; optional?: boolean; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-sm font-medium">
        {label}
        {optional && <span className="font-normal text-muted"> ({t("common.optional")})</span>}
      </span>
      {children}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

export function Alert({ tone = "danger", children }: { tone?: "danger" | "success" | "warning"; children: ReactNode }) {
  const style = tone === "danger" ? "bg-danger-bg text-danger" : tone === "success" ? "bg-success-bg text-success" : "bg-warning-bg text-warning";
  return (
    <p role={tone === "danger" ? "alert" : "status"} className={`rounded-lg px-3 py-2 text-sm ${style}`}>
      {children}
    </p>
  );
}

export function Card({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-border p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-bold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-background p-5 sm:rounded-2xl"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold">{title}</h2>
          <button type="button" onClick={onClose} aria-label={t("common.close")} className="size-10 rounded-lg text-xl text-muted">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Loading() {
  return <p className="py-8 text-center text-muted">{t("common.loading")}</p>;
}

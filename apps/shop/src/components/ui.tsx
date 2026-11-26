"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";

// عناصر واجهة مشتركة: مريحة على الهاتف والتابلت (أزرار كبيرة، مسافات مريحة).

export function Screen({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1.5rem,env(safe-area-inset-top))]">
      {children}
    </main>
  );
}

type Variant = "primary" | "secondary" | "ghost";

const VARIANT: Record<Variant, string> = {
  primary: "bg-primary text-on-primary font-semibold",
  secondary: "border border-border bg-background",
  ghost: "text-muted underline-offset-4 hover:underline",
};

export function Button({
  variant = "primary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      {...props}
      className={`min-h-12 rounded-xl px-4 text-base transition-opacity disabled:opacity-50 ${VARIANT[variant]} ${className}`}
    />
  );
}

export function Alert({ tone = "danger", children }: { tone?: "danger" | "info"; children: ReactNode }) {
  const style = tone === "danger" ? "bg-danger-bg text-danger" : "bg-info-bg text-info";
  return (
    <p role={tone === "danger" ? "alert" : "status"} className={`rounded-xl px-4 py-3 text-sm ${style}`}>
      {children}
    </p>
  );
}

export const inputClass =
  "min-h-12 w-full rounded-xl border border-border bg-background px-4 text-base outline-none focus:border-primary";

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

export function Loading({ label }: { label: string }) {
  return <p className="py-10 text-center text-muted">{label}</p>;
}

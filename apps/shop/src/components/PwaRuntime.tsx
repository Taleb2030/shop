"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { captureInstallPrompt } from "@/lib/install";
import { useOnline } from "@/lib/network";
import { syncOutbox, useOutbox } from "@/lib/offline";

// يعمل في كل الصفحات (القسم 2.18، 11.14):
// - يسجّل الـ Service Worker، ويطبّق النسخة الجديدة في لحظة آمنة (عند فتح التطبيق أو في الرئيسية).
// - يرسل العمليات المحفوظة في الجهاز عند عودة الإنترنت.
// - شريط «بلا إنترنت» و«عمليات لم تُرسل».

function registerServiceWorker() {
  if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    // أول تثبيت لا يحتاج إعادة تحميل؛ النسخة الجديدة تحتاجه
    if (!hadController || reloading) return;
    reloading = true;
    window.location.reload();
  });

  navigator.serviceWorker
    .register("/sw.js")
    .then((reg) => {
      // لحظة آمنة: الرئيسية، فلا يضيع نموذج قيد الكتابة
      const applyIfSafe = () => {
        if (reg.waiting && hadController && window.location.pathname === "/") reg.waiting.postMessage("SKIP_WAITING");
      };
      applyIfSafe();
      reg.addEventListener("updatefound", () => {
        const worker = reg.installing;
        worker?.addEventListener("statechange", () => worker.state === "installed" && applyIfSafe());
      });
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState !== "visible") return;
        reg.update().catch(() => {});
        applyIfSafe();
      });
      window.setInterval(applyIfSafe, 30_000);
    })
    .catch(() => {});
}

export function PwaRuntime() {
  const { t } = useI18n();
  const online = useOnline();
  const ops = useOutbox();

  useEffect(() => {
    captureInstallPrompt();
    registerServiceWorker();
  }, []);

  // الإرسال: عند الفتح، وعند عودة الإنترنت، وعند العودة إلى التطبيق، وكل 30 ثانية
  useEffect(() => {
    const tick = () => void syncOutbox();
    tick();
    window.addEventListener("online", tick);
    const onVisible = () => document.visibilityState === "visible" && tick();
    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setInterval(tick, 30_000);
    return () => {
      window.removeEventListener("online", tick);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(timer);
    };
  }, []);

  const pending = ops.filter((o) => o.status === "pending").length;
  const failed = ops.filter((o) => o.status === "failed").length;
  if (online && pending === 0 && failed === 0) return null;

  return (
    <div role="status" className="sticky top-0 z-40 border-b border-border bg-surface px-4 py-2 text-sm">
      <div className="mx-auto flex max-w-md flex-wrap items-center justify-between gap-x-3 gap-y-1">
        {!online && <span className="font-semibold text-warning">{t("offline.banner")}</span>}
        {(pending > 0 || failed > 0) && (
          <Link href="/outbox" className="underline">
            {failed > 0 ? <span className="font-semibold text-danger">{t("offline.failedCount", { count: failed })}</span> : null}
            {failed > 0 && pending > 0 ? " · " : null}
            {pending > 0 ? t("offline.pendingCount", { count: pending }) : null}
          </Link>
        )}
      </div>
    </div>
  );
}

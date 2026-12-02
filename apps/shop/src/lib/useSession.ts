"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/i18n/I18nProvider";
import { loadSession, readCachedSession, routeFor, signOut, signOutReplaced, type SessionInfo } from "./session";

const HEARTBEAT_MS = 60_000;

/**
 * يحمي صفحات التطبيق بعد الدخول. page: "app" لكل صفحات التطبيق العادية، أو صفحة خاصة.
 * إن كان مكان المستخدم غيرها يُعاد توجيهه:
 * - بلا جلسة ← /login
 * - نُقلت الجلسة إلى جهاز آخر ← خروج + /login مع رسالة
 * - كلمة مرور مؤقتة ← /change-password
 * - محل منتهٍ أو موقوف ← /locked
 * يُعاد الفحص كل دقيقة وعند العودة إلى التطبيق، فيخرج الجهاز القديم بعد نقل الجلسة.
 */
export function useSession(page: "app" | "/change-password" | "/locked") {
  const router = useRouter();
  const { locale, setLocale } = useI18n();
  const [session, setSession] = useState<SessionInfo | null>(null);
  const localeRef = useRef(locale);
  useEffect(() => {
    localeRef.current = locale;
  }, [locale]);

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      let state;
      try {
        state = await loadSession();
      } catch {
        // بلا إنترنت: آخر جلسة ناجحة في هذا الجهاز (القسم 2.18)، والتطبيق يعمل بالعمليات المسموحة.
        const cached = readCachedSession();
        if (cached && !cancelled) {
          const target = routeFor(cached);
          const here = target === "/" ? "app" : target;
          if (here !== page) router.replace(target);
          else setSession((s) => s ?? cached);
        }
        return;
      }
      if (cancelled) return;
      if (state.kind === "signed_out") {
        await signOut();
        router.replace("/login");
        return;
      }
      if (state.kind === "device_replaced") {
        await signOutReplaced();
        router.replace("/login");
        return;
      }
      const s = state.session;
      // لغة المستخدم المحفوظة في حسابه (القسم 11.4)
      if (s.staff.locale !== localeRef.current) setLocale(s.staff.locale);
      const target = routeFor(s);
      const here = target === "/" ? "app" : target;
      if (here !== page) {
        router.replace(target);
        return;
      }
      setSession(s);
    };

    void run();
    const timer = window.setInterval(() => void run(), HEARTBEAT_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void run();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [page, router, setLocale]);

  const logout = useCallback(async () => {
    await signOut();
    router.replace("/login");
  }, [router]);

  return { session, logout };
}

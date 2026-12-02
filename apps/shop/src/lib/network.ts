"use client";

import { useEffect, useState } from "react";

// حالة الاتصال. «بلا إنترنت» = المتصفح يقول ذلك، أو فشل الطلب قبل أن يصل إلى الخادم.

export function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/** خطأ شبكة (لم يصل الطلب أو لم يصل الرد)، لا خطأ من قاعدة البيانات. */
export function isNetworkError(err: unknown): boolean {
  if (isOffline()) return true;
  const message =
    err && typeof err === "object" && "message" in err ? String((err as { message: unknown }).message) : String(err ?? "");
  return /failed to fetch|load failed|networkerror|network request failed|fetch failed|the internet connection appears to be offline/i.test(message);
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

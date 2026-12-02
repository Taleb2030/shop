"use client";

// الإضافة إلى الشاشة الرئيسية (القسم 2.18، 11.14).

/** نافذة «تثبيت» في أندرويد (Chrome): تُلتقط مبكراً وتُعرض من زر «تثبيت». */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();

export function captureInstallPrompt() {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    listeners.forEach((l) => l());
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    listeners.forEach((l) => l());
  });
}

export function canPromptInstall() {
  return deferred != null;
}

export async function promptInstall() {
  if (!deferred) return;
  await deferred.prompt();
  await deferred.userChoice.catch(() => null);
  deferred = null;
  listeners.forEach((l) => l());
}

export function onInstallPromptChange(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** آيفون أو آيباد (الآيباد الحديث يقول إنه Mac، لكنه يعمل باللمس). */
export function isIOS() {
  if (typeof navigator === "undefined") return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function isIPad() {
  return isIOS() && !/iPhone|iPod/.test(navigator.userAgent);
}

/** مفتوح من أيقونة الشاشة الرئيسية؟ */
export function isStandalone() {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

const GUIDE_SEEN = "skolka-install-guide-seen";
const LATER_UNTIL = "skolka-install-later-until";

function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // لا شيء
  }
}

export const guideSeen = () => read(GUIDE_SEEN) === "1";
export const markGuideSeen = () => write(GUIDE_SEEN, "1");
/** «لاحقاً» تخفي الشريط 3 أيام (11.14). */
export const laterActive = () => Number(read(LATER_UNTIL) ?? 0) > Date.now();
export const setLater = () => write(LATER_UNTIL, String(Date.now() + 3 * 86_400_000));

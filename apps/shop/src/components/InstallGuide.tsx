"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  canPromptInstall,
  guideSeen,
  isIOS,
  isIPad,
  isStandalone,
  laterActive,
  markGuideSeen,
  onInstallPromptChange,
  promptInstall,
  setLater,
} from "@/lib/install";
import { Sheet } from "./Sheet";
import { Button } from "./ui";

// الإضافة إلى الشاشة الرئيسية (القسم 2.18، 11.14):
// - الشرح الكامل بالصور مرة عند أول دخول من Safari.
// - بعده شريط صغير في الرئيسية فيه «كيف؟» و«لاحقاً» (يخفيه 3 أيام).
// - أندرويد: زر «تثبيت» مباشر.
// الصور رسوم مبسطة لواجهة Safari، لا لقطات شاشة.

const INK = "currentColor";
const HL = "#f2b824";

function ShareGlyph({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`} fill="none" stroke={INK} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
      <path d="M-8 -2 H-12 V16 H12 V-2 H8" />
      <path d="M0 8 V-14 M-6 -8 L0 -14 L6 -8" />
    </g>
  );
}

function Step1({ ipad }: { ipad: boolean }) {
  // الآيفون: زر المشاركة أسفل الشاشة. الآيباد: أعلاها.
  const barY = ipad ? 26 : 174;
  return (
    <svg viewBox="0 0 240 200" className="h-40 w-full text-foreground" style={{ direction: "ltr" }} aria-hidden>
      <rect x="40" y="6" width="160" height="188" rx="18" fill="none" stroke={INK} strokeOpacity={0.35} strokeWidth={2} />
      <rect x="52" y={barY - 14} width="136" height="28" rx="10" fill={INK} fillOpacity={0.06} />
      <path d={`M66 ${barY} l-6 0 m0 0 l5 -5 m-5 5 l5 5`} stroke={INK} strokeOpacity={0.4} strokeWidth={2} fill="none" />
      <circle cx="120" cy={barY} r="17" fill={HL} fillOpacity={0.25} stroke={HL} strokeWidth={2.5} />
      <ShareGlyph x={120} y={barY} s={0.7} />
      <g fill={INK} fillOpacity={0.4}>
        <circle cx="164" cy={barY} r="2.2" />
        <circle cx="171" cy={barY} r="2.2" />
        <circle cx="178" cy={barY} r="2.2" />
      </g>
      <g fill={INK} fillOpacity={0.12}>
        <rect x="58" y={ipad ? 56 : 30} width="124" height="10" rx="5" />
        <rect x="58" y={ipad ? 74 : 48} width="96" height="10" rx="5" />
        <rect x="58" y={ipad ? 92 : 66} width="110" height="10" rx="5" />
      </g>
    </svg>
  );
}

function Step2({ label }: { label: string }) {
  return (
    <svg viewBox="0 0 240 200" className="h-40 w-full text-foreground" style={{ direction: "ltr" }} aria-hidden>
      <rect x="30" y="20" width="180" height="170" rx="16" fill={INK} fillOpacity={0.05} stroke={INK} strokeOpacity={0.25} strokeWidth={1.5} />
      {[0, 1, 3].map((i) => (
        <rect key={i} x="44" y={36 + i * 38} width="152" height="28" rx="8" fill={INK} fillOpacity={0.07} />
      ))}
      <rect x="44" y={36 + 2 * 38} width="152" height="28" rx="8" fill={HL} fillOpacity={0.22} stroke={HL} strokeWidth={2.5} />
      <g transform={`translate(176 ${50 + 2 * 38})`} fill="none" stroke={INK} strokeWidth={2} strokeLinecap="round">
        <rect x="-9" y="-9" width="18" height="18" rx="4" />
        <path d="M0 -4 V4 M-4 0 H4" />
      </g>
      <text x="160" y={55 + 2 * 38} textAnchor="end" fontSize="11" fontWeight="700" fill={INK}>
        {label}
      </text>
    </svg>
  );
}

function Step3({ add, name }: { add: string; name: string }) {
  return (
    <svg viewBox="0 0 240 200" className="h-40 w-full text-foreground" style={{ direction: "ltr" }} aria-hidden>
      <rect x="30" y="20" width="180" height="160" rx="16" fill={INK} fillOpacity={0.05} stroke={INK} strokeOpacity={0.25} strokeWidth={1.5} />
      <rect x="150" y="30" width="50" height="24" rx="8" fill={HL} fillOpacity={0.25} stroke={HL} strokeWidth={2.5} />
      <text x="175" y="47" textAnchor="middle" fontSize="12" fontWeight="700" fill={INK}>
        {add}
      </text>
      <image href="/icons/icon-192.png" x="90" y="72" width="60" height="60" preserveAspectRatio="xMidYMid meet" style={{ clipPath: "inset(0 round 14px)" }} />
      <text x="120" y="156" textAnchor="middle" fontSize="13" fontWeight="700" fill={INK}>
        {name}
      </text>
    </svg>
  );
}

export function InstallGuideSheet({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const ipad = isIPad();
  const steps = [
    { text: ipad ? t("install.step1Ipad") : t("install.step1"), art: <Step1 ipad={ipad} /> },
    { text: t("install.step2", { label: t("install.addLabel") }), art: <Step2 label={t("install.addLabel")} /> },
    { text: t("install.step3", { add: t("install.addButton") }), art: <Step3 add={t("install.addButton")} name={t("app.name")} /> },
  ];
  return (
    <Sheet title={t("install.title")} onClose={onClose}>
      <p className="mb-4 text-sm text-muted">{t("install.why")}</p>
      <ol className="flex flex-col gap-4">
        {steps.map((s, i) => (
          <li key={i} className="rounded-xl border border-border p-3">
            {s.art}
            <p className="mt-2 text-sm">
              <span className="font-bold">{i + 1}. </span>
              {s.text}
            </p>
          </li>
        ))}
      </ol>
      <Button onClick={onClose} className="mt-4 w-full">
        {t("install.gotIt")}
      </Button>
    </Sheet>
  );
}

/** في الرئيسية: الشرح عند أول دخول، ثم شريط التذكير. */
export function InstallReminder() {
  const { t } = useI18n();
  const [mode, setMode] = useState<"hidden" | "banner" | "guide">("hidden");
  const [android, setAndroid] = useState(false);

  useEffect(() => {
    const decide = () => {
      if (isStandalone()) return setMode("hidden");
      const ios = isIOS();
      const prompt = canPromptInstall();
      setAndroid(!ios && prompt);
      if (ios && !guideSeen()) return setMode("guide");
      if ((ios || prompt) && !laterActive()) return setMode("banner");
      setMode("hidden");
    };
    decide();
    const off = onInstallPromptChange(decide);
    return () => {
      off();
    };
  }, []);

  if (mode === "hidden") return null;
  if (mode === "guide") {
    return (
      <InstallGuideSheet
        onClose={() => {
          markGuideSeen();
          setMode("banner");
        }}
      />
    );
  }
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border bg-surface px-3 py-2 text-sm">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icons/icon-192.png" alt="" className="size-9 shrink-0 rounded-lg" />
      <span className="min-w-0 flex-1">{t("install.banner")}</span>
      {android ? (
        <button type="button" onClick={() => void promptInstall()} className="shrink-0 rounded-lg bg-primary px-3 py-1.5 font-semibold text-on-primary">
          {t("install.installButton")}
        </button>
      ) : (
        <button type="button" onClick={() => setMode("guide")} className="shrink-0 rounded-lg bg-primary px-3 py-1.5 font-semibold text-on-primary">
          {t("install.how")}
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          setLater();
          setMode("hidden");
        }}
        className="shrink-0 px-1 text-muted"
      >
        {t("install.later")}
      </button>
    </div>
  );
}

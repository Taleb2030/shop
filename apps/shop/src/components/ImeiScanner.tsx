"use client";

import { useEffect, useRef, useState } from "react";
import { extractImei } from "@phone-shops/core";
import { useI18n } from "@/i18n/I18nProvider";
import { Alert, Button } from "./ui";
import { Icon } from "./Icon";

// مسح باركود IMEI بالكاميرا من علبة الهاتف (القسم 2.5). يعمل في Safari على الآيفون عبر HTTPS (القسم 2.18).
// القارئ (zxing wasm) يُخدَم من التطبيق نفسه: public/zxing/zxing_reader.wasm (scripts/copy-zxing.mjs).
// يقرأ فقط أرقام IMEI الصحيحة (15 رقماً + خانة التحقق)، فيتجاهل رموز العلبة الأخرى.

const SCAN_INTERVAL_MS = 250;
const SAME_CODE_PAUSE_MS = 2500;

type ScannerError = "camera_https" | "camera_denied" | "camera_unavailable";

function beep(ctx: AudioContext | null) {
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = 1200;
  gain.gain.value = 0.15;
  osc.connect(gain).connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + 0.12);
}

export function ImeiScanner({ onDetect }: { onDetect: (imei: string) => void }) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement>(null);
  const onDetectRef = useRef(onDetect);
  const audioRef = useRef<AudioContext | null>(null);
  const [active, setActive] = useState(false);
  const [error, setError] = useState<ScannerError | null>(null);

  useEffect(() => {
    onDetectRef.current = onDetect;
  }, [onDetect]);

  useEffect(() => {
    if (!active) return;
    let stream: MediaStream | null = null;
    let timer: number | null = null;
    let stopped = false;
    let last = { code: "", at: 0 };

    (async () => {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setError("camera_https");
        setActive(false);
        return;
      }
      try {
        const { BarcodeDetector, setZXingModuleOverrides } = await import("barcode-detector/ponyfill");
        setZXingModuleOverrides({
          locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? `/zxing/${path}` : prefix + path),
        });
        const detector = new BarcodeDetector({ formats: ["code_128", "code_39", "qr_code", "data_matrix"] });

        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (stopped) return;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();

        const tick = async () => {
          if (stopped) return;
          try {
            if (video.readyState >= 2) {
              const found = await detector.detect(video);
              for (const code of found) {
                const imei = extractImei(code.rawValue);
                if (!imei) continue;
                const now = Date.now();
                if (imei === last.code && now - last.at < SAME_CODE_PAUSE_MS) continue;
                last = { code: imei, at: now };
                navigator.vibrate?.(80);
                beep(audioRef.current);
                onDetectRef.current(imei);
                break;
              }
            }
          } catch {
            // إطار غير مقروء: نحاول الإطار التالي
          }
          if (!stopped) timer = window.setTimeout(tick, SCAN_INTERVAL_MS);
        };
        void tick();
      } catch (e) {
        const name = (e as { name?: string })?.name;
        setError(name === "NotAllowedError" || name === "SecurityError" ? "camera_denied" : "camera_unavailable");
        setActive(false);
      }
    })();

    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [active]);

  function start() {
    setError(null);
    // الصوت يحتاج لمسة من المستخدم على الآيفون: نُنشئه عند الضغط.
    if (!audioRef.current) {
      try {
        const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        audioRef.current = Ctx ? new Ctx() : null;
      } catch {
        audioRef.current = null;
      }
    }
    setActive(true);
  }

  return (
    <div className="flex flex-col gap-3">
      {active ? (
        <>
          <div className="relative overflow-hidden rounded-2xl bg-black">
            <video ref={videoRef} playsInline muted className="aspect-[4/3] w-full object-cover" />
            <div className="pointer-events-none absolute inset-x-6 top-1/2 h-0.5 -translate-y-1/2 bg-red-500/80" />
          </div>
          <p className="text-center text-sm text-muted">{t("scanner.hint")}</p>
          <Button variant="secondary" onClick={() => setActive(false)}>
            {t("scanner.stop")}
          </Button>
        </>
      ) : (
        <button
          type="button"
          onClick={start}
          className="flex items-center gap-3 rounded-2xl border border-dashed border-primary bg-surface p-3.5 text-start active:opacity-80"
        >
          <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary text-gold-bright">
            <Icon name="scan" />
          </span>
          <span className="min-w-0">
            <span className="block font-semibold">{t("scanner.start")}</span>
            <span className="block text-xs text-muted">{t("scanner.startHint")}</span>
          </span>
        </button>
      )}
      {error && <Alert>{t(`scanner.errors.${error}`)}</Alert>}
    </div>
  );
}

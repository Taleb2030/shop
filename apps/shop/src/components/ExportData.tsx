"use client";

import { useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import { buildExportFile } from "@/lib/exportExcel";
import { canShareFile, downloadFile, shareFile } from "@/lib/receipt";
import { Alert, Button } from "./ui";

// تصدير البيانات إلى Excel (القسم 2.16، 11.12). للمالك، وفي الشاشة المقفلة أيضاً.
// خطوتان: «جهّز الملف» ثم «مشاركة» أو «حفظ»، لأن Safari يطلب أن تأتي المشاركة من لمسة مباشرة.
export function ExportData() {
  const { t, locale } = useI18n();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function prepare() {
    setBusy(true);
    setError(null);
    try {
      setFile(await buildExportFile(t, locale));
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  async function share() {
    if (!file) return;
    try {
      await shareFile(file, file.name);
    } catch {
      downloadFile(file);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">{t("export.hint")}</p>
      {error && <Alert>{error}</Alert>}
      {!file ? (
        <Button onClick={() => void prepare()} disabled={busy}>
          {busy ? t("export.preparing") : t("export.prepare")}
        </Button>
      ) : (
        <>
          <p className="text-sm" dir="ltr">{file.name}</p>
          <div className="grid grid-cols-2 gap-2">
            {canShareFile(file) && <Button onClick={() => void share()}>{t("export.share")}</Button>}
            <Button variant="secondary" onClick={() => downloadFile(file)} className={canShareFile(file) ? "" : "col-span-2"}>
              {t("export.save")}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

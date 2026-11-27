"use client";

import { useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { errorMessage } from "@/i18n/labels";
import { supabase } from "@/lib/supabase";
import { Sheet } from "./Sheet";
import { Alert, Button, Field, inputClass } from "./ui";

// إلغاء عملية (القسم 2.12): تصحيح خطأ إدخال. لا حذف أبداً؛ تُعلَّم «ملغاة» مع السبب (إجباري).
// البائع: عملياته هو فقط خلال 15 دقيقة. المالك: أي عملية. القاعدة نفسها في قاعدة البيانات.
export function VoidSheet({
  title,
  description,
  rpc,
  args,
  onClose,
  onDone,
}: {
  title: string;
  description: string;
  rpc: "void_sale" | "void_transaction" | "void_return" | "void_phone_cost";
  args: Record<string, unknown>;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!reason.trim()) return setError(t("errors.void_reason_required"));
    setBusy(true);
    setError(null);
    try {
      const { error: rpcError } = await supabase().rpc(rpc, { ...args, p_reason: reason.trim() });
      if (rpcError) return setError(errorMessage(rpcError, t));
      onDone();
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={title} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <p className="text-sm text-muted">{description}</p>
        <Field label={t("void.reason")} hint={t("void.reasonHint")}>
          <input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass} />
        </Field>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" disabled={busy} className="bg-danger! text-white!">
          {busy ? t("common.saving") : t("void.confirm")}
        </Button>
      </form>
    </Sheet>
  );
}

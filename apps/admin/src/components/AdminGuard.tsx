"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { isPlatformAdmin, supabase } from "@/lib/supabase";
import { t } from "@/i18n/t";

// يحمي صفحات اللوحة: يجب أن يكون المستخدم مسجّلاً ومن Mauri-Alpha.
// هذه راحة للواجهة فقط؛ الحماية الحقيقية في RLS والدوال وEdge Functions.
export function AdminGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const sb = supabase();
      const { data } = await sb.auth.getSession();
      const user = data.session?.user;
      if (!user) {
        router.replace("/login");
        return;
      }
      if (!(await isPlatformAdmin(user.id))) {
        await sb.auth.signOut();
        router.replace("/login");
        return;
      }
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (!ready) {
    return <p className="p-6 text-muted">{t("common.loading")}</p>;
  }
  return <>{children}</>;
}

export function SignOutButton() {
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={async () => {
        await supabase().auth.signOut();
        router.replace("/login");
      }}
      className="min-h-11 rounded-lg border border-border px-4 text-sm"
    >
      {t("common.signOut")}
    </button>
  );
}

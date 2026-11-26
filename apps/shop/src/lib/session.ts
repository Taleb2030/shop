import type { Locale } from "@/i18n/config";
import { getDeviceId, setLoginNotice } from "./device";
import { supabase } from "./supabase";

// ما تعيده public.my_session() (supabase/migrations/20261126000013_login.sql).
export interface SessionInfo {
  device: "ok";
  staff: {
    id: string;
    display_name: string;
    role: "owner" | "employee";
    can_see_cost: boolean;
    can_buy_used: boolean;
    is_active: boolean;
    locale: Locale;
    must_change_password: boolean;
  };
  shop: {
    id: string;
    name: string;
    login_code: string;
    status: "trial" | "active" | "expired" | "suspended";
    locked: boolean;
    started: boolean;
    trial_ends_at: string;
    paid_until: string | null;
  };
  support_phone: string | null;
}

export type SessionState =
  | { kind: "signed_out" }
  | { kind: "device_replaced" }
  | { kind: "ok"; session: SessionInfo };

export async function loadSession(): Promise<SessionState> {
  const sb = supabase();
  const { data } = await sb.auth.getSession();
  if (!data.session) return { kind: "signed_out" };

  const { data: info, error } = await sb.rpc("my_session");
  if (error) throw error;
  if (!info) return { kind: "signed_out" };
  if (info.device !== "ok") return { kind: "device_replaced" };
  return { kind: "ok", session: info as SessionInfo };
}

/** إلى أين يذهب المستخدم حسب حالته. */
export function routeFor(session: SessionInfo): "/change-password" | "/locked" | "/" {
  if (session.staff.must_change_password) return "/change-password";
  if (session.shop.locked) return "/locked";
  return "/";
}

/** تسجيل خروج من هذا الجهاز: يُحرَّر الجهاز النشط فلا يُسأل الجهاز التالي عن النقل. */
export async function signOut() {
  const sb = supabase();
  try {
    await sb.rpc("release_device", { p_device_id: getDeviceId() });
  } catch {
    // بلا إنترنت: الجهاز التالي سيُسأل عن النقل، وهذا مقبول.
  }
  await sb.auth.signOut({ scope: "local" });
}

/** نُقلت الجلسة إلى جهاز آخر: خروج محلي فقط (الجهاز النشط الآن هو الآخر). */
export async function signOutReplaced() {
  setLoginNotice("device_replaced");
  await supabase().auth.signOut({ scope: "local" });
}

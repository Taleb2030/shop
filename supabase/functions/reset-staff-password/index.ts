// Edge Function: reset-staff-password — المرحلة 9.
// المرجع: docs/phone-shops-build-kit.md القسم 2.1، 4، و11.12.
//
// البائع نسي كلمته: المالك يعطيه كلمة مؤقتة جديدة، فيُجبَر على تغييرها عند الدخول، ويُخرَج من جهازه.
// كلمة المرور لا تُحفظ في الجداول ولا تُسجَّل ولا تُعاد في الرد.
//
// الخطوات:
// 1) public.prepare_reset_staff_password بطلب المالك نفسه: الجهاز، والمحل غير مقفل، وmanage_staff،
//    والهدف بائع (لا مالك) من نفس المحل.
// 2) تغيير كلمة المرور في Supabase Auth (فيزيل الـ trigger علامة must_change_password).
// 3) public.finish_reset_staff_password (service role): تُعاد العلامة، ويُحرَّر الجهاز، ويُصفَّر قفل الدخول.

import { createClient } from "npm:@supabase/supabase-js@2";

const MIN_PASSWORD_LENGTH = 6; // القسم 11.3
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-device-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function fail(error: string, status = 400): Response {
  return json({ error }, status);
}

function errorKey(message: string | undefined): string {
  return message?.split(":")[0]?.trim() || "unknown";
}

interface Body {
  staff_id?: string;
  temp_password?: string;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return fail("method_not_allowed", 405);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !serviceKey || !anonKey) return fail("server_misconfigured", 500);

  const noSession = { persistSession: false, autoRefreshToken: false };
  const admin = createClient(url, serviceKey, { auth: noSession });

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return fail("not_authenticated", 401);
  const { data: userData, error: userError } = await admin.auth.getUser(token);
  if (userError || !userData?.user) return fail("not_authenticated", 401);
  const ownerId = userData.user.id;

  let body: Body;
  try {
    body = await req.json();
  } catch {
    return fail("invalid_request");
  }
  const staffId = String(body.staff_id ?? "");
  if (!UUID_RE.test(staffId)) return fail("invalid_request");
  const password = String(body.temp_password ?? "");
  if (password.length < MIN_PASSWORD_LENGTH) return fail("password_too_short");

  // 1) التحقق بطلب المالك نفسه.
  const asOwner = createClient(url, anonKey, {
    auth: noSession,
    global: {
      headers: {
        Authorization: `Bearer ${token}`,
        "x-device-id": req.headers.get("x-device-id") ?? "",
      },
    },
  });
  const { error: prepareError } = await asOwner.rpc("prepare_reset_staff_password", { p_staff_id: staffId });
  if (prepareError) return fail(errorKey(prepareError.message), 403);

  // 2) كلمة المرور الجديدة.
  const { error: updateError } = await admin.auth.admin.updateUserById(staffId, { password });
  if (updateError) {
    const code = (updateError as { code?: string }).code;
    if (code === "weak_password") return fail("password_too_short");
    console.error("updateUserById failed", updateError.message);
    return fail("auth_update_failed", 500);
  }

  // 3) إجبار التغيير، وإخراجه من جهازه.
  const { error: finishError } = await admin.rpc("finish_reset_staff_password", {
    p_owner_id: ownerId,
    p_staff_id: staffId,
  });
  if (finishError) return fail(errorKey(finishError.message), 500);

  return json({ ok: true });
});

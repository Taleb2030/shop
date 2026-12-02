// Edge Function: admin-reset-owner-password — المرحلة 10.
// المرجع: docs/phone-shops-build-kit.md القسم 2.1، 2.17، 11.4، و11.13.
//
// المالك نسي كلمته: Mauri-Alpha تعطيه كلمة مؤقتة جديدة، فيُجبَر على تغييرها عند الدخول، ويُخرَج من جهازه.
// كلمة المرور لا تُحفظ في الجداول ولا تُسجَّل ولا تُعاد في الرد.
//
// الخطوات:
// 1) المستدعي من Mauri-Alpha (platform_admins).
// 2) public.admin_shop_owner: مالك المحل.
// 3) تغيير كلمة المرور في Supabase Auth (فيزيل الـ trigger علامة must_change_password).
// 4) public.admin_finish_owner_reset: تُعاد العلامة، ويُحرَّر الجهاز، ويُسجَّل في السجل.

import { createClient } from "npm:@supabase/supabase-js@2";

const MIN_PASSWORD_LENGTH = 6; // القسم 11.3
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
function fail(error: string, status = 400): Response {
  return json({ error }, status);
}
function errorKey(message: string | undefined): string {
  return message?.split(":")[0]?.trim() || "unknown";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return fail("method_not_allowed", 405);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return fail("server_misconfigured", 500);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  // 1) من المستدعي؟
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return fail("not_authenticated", 401);
  const { data: userData, error: userError } = await admin.auth.getUser(token);
  if (userError || !userData?.user) return fail("not_authenticated", 401);
  const adminId = userData.user.id;
  const { data: adminRow, error: adminError } = await admin.from("platform_admins").select("user_id").eq("user_id", adminId).maybeSingle();
  if (adminError) return fail("unknown", 500);
  if (!adminRow) return fail("forbidden", 403);

  let body: { shop_id?: string; temp_password?: string };
  try {
    body = await req.json();
  } catch {
    return fail("invalid_request");
  }
  const shopId = String(body.shop_id ?? "");
  if (!UUID_RE.test(shopId)) return fail("invalid_request");
  const password = String(body.temp_password ?? "");
  if (password.length < MIN_PASSWORD_LENGTH) return fail("password_too_short");

  // 2) المالك
  const { data: ownerId, error: ownerError } = await admin.rpc("admin_shop_owner", { p_admin_id: adminId, p_shop_id: shopId });
  if (ownerError || !ownerId) return fail(errorKey(ownerError?.message ?? "not_found"));

  // 3) كلمة المرور الجديدة
  const { error: updateError } = await admin.auth.admin.updateUserById(String(ownerId), { password });
  if (updateError) {
    if ((updateError as { code?: string }).code === "weak_password") return fail("password_too_short");
    console.error("updateUserById failed", updateError.message);
    return fail("auth_update_failed", 500);
  }

  // 4) إجبار التغيير، والسجل
  const { error: finishError } = await admin.rpc("admin_finish_owner_reset", { p_admin_id: adminId, p_shop_id: shopId });
  if (finishError) return fail(errorKey(finishError.message), 500);

  return json({ ok: true });
});

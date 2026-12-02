// Edge Function: admin-delete-shop — المرحلة 10.
// المرجع: docs/phone-shops-build-kit.md القسم 2.16، 2.17، 11.2، و11.13.
//
// الحذف النهائي للمحل: لا يتم إلا بطلب المالك (مسجّل مسبقاً)، وبعد تأكيد أنه أخذ نسخة Excel، وكتابة رمز المحل.
// يُحذف المحل وكل بياناته، ثم حسابات مستخدميه في Supabase Auth. دفعات الاشتراك وسجل العمليات تبقى.
//
// الخطوات:
// 1) المستدعي من Mauri-Alpha (platform_admins).
// 2) public.admin_delete_shop: الشروط، والسجل، وحذف المحل (transaction واحدة). تعيد معرّفات المستخدمين.
// 3) حذف حسابات المستخدمين من Auth. إن فشل حذف حساب، يبقى حساباً بلا محل لا يرى شيئاً (11.2)، ويُذكر في الرد.

import { createClient } from "npm:@supabase/supabase-js@2";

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

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return fail("not_authenticated", 401);
  const { data: userData, error: userError } = await admin.auth.getUser(token);
  if (userError || !userData?.user) return fail("not_authenticated", 401);
  const adminId = userData.user.id;
  const { data: adminRow, error: adminError } = await admin.from("platform_admins").select("user_id").eq("user_id", adminId).maybeSingle();
  if (adminError) return fail("unknown", 500);
  if (!adminRow) return fail("forbidden", 403);

  let body: { shop_id?: string; login_code?: string; owner_has_export?: boolean };
  try {
    body = await req.json();
  } catch {
    return fail("invalid_request");
  }
  const shopId = String(body.shop_id ?? "");
  if (!UUID_RE.test(shopId)) return fail("invalid_request");

  // 2) المحل وبياناته
  const { data: users, error: deleteError } = await admin.rpc("admin_delete_shop", {
    p_admin_id: adminId,
    p_shop_id: shopId,
    p_login_code: String(body.login_code ?? ""),
    p_owner_has_export: body.owner_has_export === true,
  });
  if (deleteError) return fail(errorKey(deleteError.message));

  // 3) حسابات المستخدمين
  let failed = 0;
  for (const id of (users ?? []) as string[]) {
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) {
      failed++;
      console.error("deleteUser failed", error.message);
    }
  }

  return json({ ok: true, users_deleted: ((users ?? []) as string[]).length - failed, users_failed: failed });
});

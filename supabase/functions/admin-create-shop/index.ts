// Edge Function: admin-create-shop — المرحلة 2.
// المرجع: docs/phone-shops-build-kit.md القسم 2.1 و2.17 و4.
//
// يُلصق كما هو في Supabase ← Edge Functions ← Deploy a new function ← Via Editor،
// باسم admin-create-shop، مع إبقاء «Verify JWT» مفعّلاً.
//
// الخطوات:
// 1) تتأكد أن المستدعي من Mauri-Alpha (platform_admins).
// 2) تُنشئ حساب المالك في Supabase Auth ببريد داخلي وهمي وكلمة المرور المؤقتة.
//    كلمة المرور لا تُحفظ في الجداول ولا تُسجَّل ولا تُعاد في الرد.
// 3) تستدعي public.admin_create_shop (المحل + المالك + السجل في transaction واحدة).
//    إن فشلت، يُحذف حساب المالك حتى لا يبقى حساب بلا محل.

import { createClient } from "npm:@supabase/supabase-js@2";

const MIN_PASSWORD_LENGTH = 6; // القسم 11
const LOGIN_CODE_RE = /^[a-z0-9]{3,20}$/; // القسم 11

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/** الأخطاء مفاتيح ترجمة تعرضها اللوحة (apps/admin/src/i18n/messages/ar.json → errors). */
function fail(error: string, status = 400): Response {
  return json({ error }, status);
}

interface Body {
  name?: string;
  login_code?: string;
  owner_name?: string;
  owner_phone?: string;
  city?: string | null;
  trial_days?: number;
  monthly_price?: number;
  temp_password?: string;
}

function randomId(): string {
  return crypto.randomUUID().replaceAll("-", "").slice(0, 16);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return fail("method_not_allowed", 405);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return fail("server_misconfigured", 500);

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 1) من المستدعي؟
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return fail("not_authenticated", 401);
  const { data: userData, error: userError } = await admin.auth.getUser(token);
  if (userError || !userData?.user) return fail("not_authenticated", 401);
  const callerId = userData.user.id;

  const { data: adminRow, error: adminError } = await admin
    .from("platform_admins")
    .select("user_id")
    .eq("user_id", callerId)
    .maybeSingle();
  if (adminError) return fail("unknown", 500);
  if (!adminRow) return fail("forbidden", 403);

  // 2) التحقق الأولي (التحقق الكامل في قاعدة البيانات).
  let body: Body;
  try {
    body = await req.json();
  } catch {
    return fail("invalid_request");
  }

  const loginCode = String(body.login_code ?? "").trim().toLowerCase();
  if (!LOGIN_CODE_RE.test(loginCode)) return fail("invalid_login_code");

  const password = String(body.temp_password ?? "");
  if (password.length < MIN_PASSWORD_LENGTH) return fail("password_too_short");

  const { data: existing, error: existingError } = await admin
    .from("shops")
    .select("id")
    .eq("login_code", loginCode)
    .maybeSingle();
  if (existingError) return fail("unknown", 500);
  if (existing) return fail("login_code_taken");

  // بريد داخلي وهمي لا يراه أحد (القسم 2.1).
  const email = `u-${randomId()}@${loginCode}.shops.internal`;
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (createError || !created?.user) {
    const code = (createError as { code?: string } | null)?.code;
    if (code === "weak_password") return fail("password_too_short");
    console.error("createUser failed", createError?.message);
    return fail("auth_create_failed", 500);
  }
  const ownerId = created.user.id;

  // 3) المحل + المالك + السجل.
  const { data: shopId, error: rpcError } = await admin.rpc("admin_create_shop", {
    p_admin_id: callerId,
    p_owner_user_id: ownerId,
    p_name: body.name ?? "",
    p_login_code: loginCode,
    p_owner_name: body.owner_name ?? "",
    p_owner_phone: body.owner_phone ?? "",
    p_city: body.city ?? null,
    p_trial_days: Number.isInteger(body.trial_days) ? body.trial_days : null,
    p_monthly_price: Number.isInteger(body.monthly_price) ? body.monthly_price : null,
  });

  if (rpcError) {
    await admin.auth.admin.deleteUser(ownerId);
    const key = rpcError.message?.split(":")[0]?.trim() || "unknown";
    return fail(key);
  }

  return json({ shop_id: shopId, login_code: loginCode }, 201);
});

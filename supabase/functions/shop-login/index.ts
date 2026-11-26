// Edge Function: shop-login — المرحلة 3.
// المرجع: docs/phone-shops-build-kit.md القسم 2.1 و4 و11.4.
//
// تستقبل رمز المحل + معرّف المستخدم المختار من القائمة + كلمة المرور، وتعيد الجلسة.
// البريد الداخلي الوهمي (u-…@<login_code>.shops.internal) لا يصل إلى الجهاز أبداً.
//
// الخطوات:
// 1) public.shop_login_begin: المستخدم نشط، ومن نفس المحل، وغير مقفل.
// 2) تسجيل الدخول بالبريد الداخلي وكلمة المرور.
// 3) public.shop_login_result: نجاح ← تصفير العدّاد وتسجيل آخر دخول. فشل ← 7 محاولات ثم قفل 15 دقيقة.
//
// الأخطاء مفاتيح ترجمة يعرضها تطبيق المحل (apps/shop/src/i18n/messages/*.json → errors).

import { createClient } from "npm:@supabase/supabase-js@2";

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

interface Body {
  login_code?: string;
  staff_id?: string;
  password?: string;
}

interface LoginCheck {
  ok: boolean;
  error?: string;
  locked_until?: string;
  attempts_left?: number;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !serviceKey || !anonKey) return json({ error: "server_misconfigured" }, 500);

  const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
  const admin = createClient(url, serviceKey, noSession);

  let body: Body;
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid_request" }, 400);
  }
  const loginCode = String(body.login_code ?? "").trim().toLowerCase();
  const staffId = String(body.staff_id ?? "");
  const password = String(body.password ?? "");
  if (!loginCode || !UUID_RE.test(staffId) || !password) {
    return json({ error: "invalid_credentials" }, 401);
  }

  // 1) قبل المحاولة
  const { data: begin, error: beginError } = await admin.rpc("shop_login_begin", {
    p_login_code: loginCode,
    p_staff_id: staffId,
  });
  if (beginError) return json({ error: "unknown" }, 500);
  const check = begin as LoginCheck;
  if (!check.ok) return json(check, 401);

  // 2) البريد الداخلي، ثم تسجيل الدخول
  const { data: userData, error: userError } = await admin.auth.admin.getUserById(staffId);
  const email = userData?.user?.email;
  if (userError || !email) return json({ error: "invalid_credentials" }, 401);

  const client = createClient(url, anonKey, noSession);
  const { data: signIn, error: signInError } = await client.auth.signInWithPassword({ email, password });

  if (signInError || !signIn?.session) {
    // حدّ الطلبات في Supabase Auth ليس كلمة مرور خاطئة: لا يُحسب محاولة.
    if (signInError?.status === 429) return json({ error: "too_many_requests" }, 429);
    const { data: result } = await admin.rpc("shop_login_result", { p_staff_id: staffId, p_success: false });
    return json((result as LoginCheck) ?? { ok: false, error: "invalid_credentials" }, 401);
  }

  // 3) نجاح
  await admin.rpc("shop_login_result", { p_staff_id: staffId, p_success: true });

  const s = signIn.session;
  return json({
    ok: true,
    session: {
      access_token: s.access_token,
      refresh_token: s.refresh_token,
      expires_in: s.expires_in,
      expires_at: s.expires_at,
      token_type: s.token_type,
    },
  });
});

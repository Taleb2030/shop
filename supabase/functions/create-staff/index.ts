// Edge Function: create-staff — المرحلة 9.
// المرجع: docs/phone-shops-build-kit.md القسم 2.1، 2.2، 4، و11.12.
//
// المالك يُنشئ حساب بائع: الاسم، وكلمة مرور مؤقتة، والصلاحيتان.
// كلمة المرور لا تُحفظ في الجداول ولا تُسجَّل ولا تُعاد في الرد.
//
// الخطوات:
// 1) public.prepare_create_staff بطلب المالك نفسه (رمزه وجهازه): الجهاز النشط، وكلمة المرور غير المؤقتة،
//    والمحل غير مقفل، والصلاحية manage_staff، والاسم صالح وغير مكرر. تعيد رمز المحل.
// 2) حساب Supabase Auth ببريد داخلي وهمي (القسم 2.1) والكلمة المؤقتة.
// 3) public.finish_create_staff (service role): يُضاف بائعاً يُجبَر على تغيير كلمته.
//    إن فشلت، يُحذف حساب Auth حتى لا يبقى حساب بلا بائع.

import { createClient } from "npm:@supabase/supabase-js@2";

const MIN_PASSWORD_LENGTH = 6; // القسم 11.3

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

/** الأخطاء مفاتيح ترجمة يعرضها تطبيق المحل (apps/shop/src/i18n/messages/*.json → errors). */
function fail(error: string, status = 400): Response {
  return json({ error }, status);
}

function errorKey(message: string | undefined): string {
  return message?.split(":")[0]?.trim() || "unknown";
}

interface Body {
  display_name?: string;
  temp_password?: string;
  can_see_cost?: boolean;
  can_buy_used?: boolean;
}

function randomId(): string {
  return crypto.randomUUID().replaceAll("-", "").slice(0, 16);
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

  const authHeader = req.headers.get("Authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "");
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
  const password = String(body.temp_password ?? "");
  if (password.length < MIN_PASSWORD_LENGTH) return fail("password_too_short");

  // 1) التحقق بطلب المالك نفسه (نفس الجهاز ونفس الجلسة).
  const asOwner = createClient(url, anonKey, {
    auth: noSession,
    global: {
      headers: {
        Authorization: `Bearer ${token}`,
        "x-device-id": req.headers.get("x-device-id") ?? "",
      },
    },
  });
  const { data: prepared, error: prepareError } = await asOwner.rpc("prepare_create_staff", {
    p_name: body.display_name ?? "",
  });
  if (prepareError) return fail(errorKey(prepareError.message), 403);
  const loginCode = String((prepared as { login_code?: string } | null)?.login_code ?? "");
  if (!loginCode) return fail("unknown", 500);

  // 2) حساب Auth ببريد داخلي وهمي لا يراه أحد.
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
  const userId = created.user.id;

  // 3) البائع.
  const { error: finishError } = await admin.rpc("finish_create_staff", {
    p_owner_id: ownerId,
    p_user_id: userId,
    p_name: body.display_name ?? "",
    p_can_see_cost: body.can_see_cost === true,
    p_can_buy_used: body.can_buy_used === true,
  });
  if (finishError) {
    await admin.auth.admin.deleteUser(userId);
    return fail(errorKey(finishError.message));
  }

  return json({ staff_id: userId }, 201);
});

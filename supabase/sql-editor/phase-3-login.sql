-- ملف مُولَّد تلقائياً بـ scripts/bundle-migrations.mjs — لا تعدّله يدوياً.
-- الملفات: 20261126000013_login.sql … 20261126000013_login.sql (1)
-- طريقة الاستعمال: انسخ الملف كاملاً والصقه في Supabase ← SQL Editor ← Run.
-- كله في transaction واحدة: إن ظهر خطأ لا يُطبَّق أي شيء.

begin;

-- ============================================================
-- 20261126000013_login.sql
-- ============================================================
-- المرحلة 3 — الدخول بالخطوات الثلاث، وتغيير كلمة المرور، والجهاز النشط.
-- المرجع: القسم 2.1، 2.16، 4، و11.4.

-- ============================================================
-- 1) أعمدة جديدة على staff
-- ============================================================

-- الجهاز النشط لكل شخص، لا لكل محل (قرار صاحب المشروع، القسم 11.4).
alter table public.shops drop column active_device_id;
alter table public.shops drop column active_device_at;

alter table public.staff
  add column active_device_id   text,
  add column active_device_at   timestamptz,
  -- لغة كل مستخدم تُحفظ في حسابه فتتبعه على أي جهاز (القسم 11.4).
  add column locale             text not null default 'ar' check (locale in ('ar', 'en', 'fr')),
  -- 7 محاولات خاطئة ← قفل 15 دقيقة (القسم 11.4).
  add column failed_login_count integer not null default 0 check (failed_login_count >= 0),
  add column locked_until       timestamptz;

-- معرّف الجهاز ومحاولات الدخول لا تُقرأ من الواجهة.
revoke select on public.staff from authenticated;
grant select (
  id, shop_id, display_name, role, can_see_cost, can_buy_used, is_active,
  must_change_password, last_login_at, created_at, locale
) on public.staff to authenticated;

-- ============================================================
-- 2) معرّف الجهاز في كل طلب
-- ============================================================

-- التطبيق يرسل x-device-id مع كل طلب. PostgREST يضع الترويسات في request.headers.
create function app.request_device_id() returns text
language sql stable set search_path = '' as $$
  select nullif(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-device-id', '');
$$;
revoke all on function app.request_device_id() from public;
grant execute on function app.request_device_id() to authenticated, service_role;

-- البائع الحالي: نشط، ومن الجهاز النشط لحسابه. الجهاز الذي نُقلت منه الجلسة لا يرى شيئاً.
create or replace function app.current_staff_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id
    from public.staff s
   where s.id = auth.uid()
     and s.is_active
     and s.active_device_id is not null
     and s.active_device_id = app.request_device_id();
$$;

create or replace function app.current_shop_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.shop_id
    from public.staff s
   where s.id = auth.uid()
     and s.is_active
     and s.active_device_id is not null
     and s.active_device_id = app.request_device_id();
$$;

-- app.require: يضيف فحص الجهاز، وتغيير كلمة المرور المؤقتة قبل أي كتابة (القسم 2.1).
create or replace function app.require(p_action text, p_ctx jsonb default '{}'::jsonb)
returns public.staff
language plpgsql stable security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
begin
  select * into v_staff from public.staff s where s.id = auth.uid() and s.is_active;
  if not found then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if v_staff.active_device_id is null or v_staff.active_device_id is distinct from app.request_device_id() then
    raise exception 'device_replaced' using errcode = '42501';
  end if;
  if v_staff.must_change_password then
    raise exception 'password_change_required' using errcode = '42501';
  end if;
  if not app.shop_is_writable(v_staff.shop_id) then
    raise exception 'shop_locked' using errcode = '42501';
  end if;
  if not app.can(v_staff.id, p_action, p_ctx) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return v_staff;
end;
$$;

-- الكتابة المباشرة في الجداول البسيطة (RLS) تمر من نفس الشرط: لا كتابة قبل تغيير كلمة المرور.
create or replace function app.shop_is_writable(p_shop_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select app.shop_effective_status(s.status, s.trial_ends_at, s.paid_until) in ('trial', 'active')
    from public.shops s where s.id = p_shop_id
  ), false)
  and not coalesce((
    select st.must_change_password from public.staff st where st.id = auth.uid()
  ), false);
$$;

-- ============================================================
-- 3) تغيير كلمة المرور المؤقتة
-- ============================================================

-- العلامة تُزال فقط عندما تتغير كلمة المرور فعلاً في Supabase Auth، فلا يمكن تجاوزها.
-- ملاحظة للمرحلة 10: إعادة تعيين كلمة المالك تغيّر كلمة المرور (فتُزال العلامة هنا)،
-- لذلك يجب أن تضبط must_change_password = true بعد التغيير.
create function app.on_auth_password_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.encrypted_password is distinct from old.encrypted_password then
    update public.staff set must_change_password = false
     where id = new.id and must_change_password;
  end if;
  return new;
end;
$$;
revoke all on function app.on_auth_password_changed() from public;

create trigger on_auth_password_changed
  after update of encrypted_password on auth.users
  for each row execute function app.on_auth_password_changed();

-- ============================================================
-- 4) الدخول: قائمة الأسماء (عامة، قبل الدخول)
-- ============================================================

-- الخطوة 2 من الدخول: أسماء المستخدمين النشطين لرمز محل (القسم 2.1 و4).
-- تعمل للمحل المنتهي أو الموقوف أيضاً: يدخل ويرى الشاشة المقفلة (القسم 2.16).
create function public.get_shop_login_list(p_login_code text)
returns table (staff_id uuid, display_name text, role public.staff_role)
language sql stable security definer set search_path = '' as $$
  select st.id, st.display_name, st.role
    from public.staff st
    join public.shops s on s.id = st.shop_id
   where s.login_code = lower(btrim(p_login_code))
     and st.is_active
   order by (st.role = 'owner') desc, st.display_name;
$$;
revoke all on function public.get_shop_login_list(text) from public;
grant execute on function public.get_shop_login_list(text) to anon, authenticated;

-- ============================================================
-- 5) الدخول: فحوص Edge Function «shop-login» (service role فقط)
-- ============================================================

-- قبل محاولة كلمة المرور: المستخدم نشط، ومن نفس المحل، وغير مقفل.
create function public.shop_login_begin(p_login_code text, p_staff_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
begin
  select st.* into v_staff
    from public.staff st
    join public.shops s on s.id = st.shop_id
   where st.id = p_staff_id
     and s.login_code = lower(btrim(p_login_code))
     and st.is_active;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid_credentials');
  end if;
  if v_staff.locked_until is not null and v_staff.locked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'account_locked', 'locked_until', v_staff.locked_until);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- بعد محاولة كلمة المرور: نجاح ← تصفير العدّاد وتسجيل آخر دخول. فشل ← 7 محاولات ثم قفل 15 دقيقة.
create function public.shop_login_result(p_staff_id uuid, p_success boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c_max_attempts constant integer := 7;
  c_lock constant interval := interval '15 minutes';
  v_count integer;
begin
  if p_success then
    update public.staff
       set failed_login_count = 0, locked_until = null, last_login_at = now()
     where id = p_staff_id;
    return jsonb_build_object('ok', true);
  end if;

  update public.staff
     set failed_login_count = failed_login_count + 1
   where id = p_staff_id
  returning failed_login_count into v_count;

  if v_count is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_credentials');
  end if;

  if v_count >= c_max_attempts then
    update public.staff
       set failed_login_count = 0, locked_until = now() + c_lock
     where id = p_staff_id;
    return jsonb_build_object('ok', false, 'error', 'account_locked', 'locked_until', now() + c_lock);
  end if;

  return jsonb_build_object('ok', false, 'error', 'invalid_credentials', 'attempts_left', c_max_attempts - v_count);
end;
$$;

revoke all on function public.shop_login_begin(text, uuid) from public, anon, authenticated;
revoke all on function public.shop_login_result(uuid, boolean) from public, anon, authenticated;
grant execute on function public.shop_login_begin(text, uuid) to service_role;
grant execute on function public.shop_login_result(uuid, boolean) to service_role;

-- ============================================================
-- 6) الجهاز النشط (لكل شخص)
-- ============================================================

-- بعد الدخول: يسجّل هذا الجهاز كجهاز نشط للمستخدم.
-- إن كان جهاز آخر نشطاً: يعيد 'other_device_active' فيسأل التطبيق «هل تريد نقل الجلسة إلى هذا الجهاز؟».
-- p_force = true بعد الموافقة: الجهاز الأول يفقد الوصول فوراً.
create function public.claim_device(p_device_id text, p_force boolean default false) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
begin
  if p_device_id is null or p_device_id !~ '^[A-Za-z0-9-]{16,64}$' then
    raise exception 'invalid_device' using errcode = '22023';
  end if;

  select * into v_staff from public.staff s where s.id = auth.uid() and s.is_active for update;
  if not found then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if v_staff.active_device_id is not null
     and v_staff.active_device_id <> p_device_id
     and not coalesce(p_force, false) then
    return 'other_device_active';
  end if;

  update public.staff
     set active_device_id = p_device_id, active_device_at = now()
   where id = v_staff.id;
  return 'ok';
end;
$$;

-- عند تسجيل الخروج: يُحرَّر الجهاز فلا يُسأل الجهاز التالي عن النقل.
create function public.release_device(p_device_id text) returns void
language sql security definer set search_path = '' as $$
  update public.staff
     set active_device_id = null, active_device_at = null
   where id = auth.uid() and active_device_id = p_device_id;
$$;

revoke all on function public.claim_device(text, boolean) from public, anon;
revoke all on function public.release_device(text) from public, anon;
grant execute on function public.claim_device(text, boolean) to authenticated;
grant execute on function public.release_device(text) to authenticated;

-- ============================================================
-- 7) حالة الجلسة للتطبيق
-- ============================================================

-- كل ما يحتاجه التطبيق ليقرر أين يذهب: الجهاز، وتغيير كلمة المرور، والشاشة المقفلة، واللغة.
-- device: 'ok' | 'replaced' (نُقلت الجلسة إلى جهاز آخر). null = ليس بائعاً نشطاً ← تسجيل خروج.
create function public.my_session() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
  v_shop  public.shops%rowtype;
  v_status public.shop_status;
begin
  select * into v_staff from public.staff s where s.id = auth.uid() and s.is_active;
  if not found then
    return null;
  end if;

  if v_staff.active_device_id is null or v_staff.active_device_id is distinct from app.request_device_id() then
    return jsonb_build_object('device', 'replaced');
  end if;

  select * into v_shop from public.shops s where s.id = v_staff.shop_id;
  v_status := app.shop_effective_status(v_shop.status, v_shop.trial_ends_at, v_shop.paid_until);

  return jsonb_build_object(
    'device', 'ok',
    'staff', jsonb_build_object(
      'id', v_staff.id,
      'display_name', v_staff.display_name,
      'role', v_staff.role,
      'can_see_cost', v_staff.can_see_cost,
      'can_buy_used', v_staff.can_buy_used,
      'is_active', v_staff.is_active,
      'locale', v_staff.locale,
      'must_change_password', v_staff.must_change_password
    ),
    'shop', jsonb_build_object(
      'id', v_shop.id,
      'name', v_shop.name,
      'login_code', v_shop.login_code,
      'status', v_status,
      'locked', v_status in ('expired', 'suspended'),
      'started', v_shop.started_at is not null,
      'trial_ends_at', v_shop.trial_ends_at,
      'paid_until', v_shop.paid_until
    ),
    'support_phone', (select ps.support_phone from public.platform_settings ps where ps.id)
  );
end;
$$;

-- اللغة تُحفظ في حساب المستخدم. تفضيل شخصي، فيُسمح به حتى في المحل المقفل.
create function public.set_my_locale(p_locale text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_locale is null or p_locale not in ('ar', 'en', 'fr') then
    raise exception 'invalid_locale' using errcode = '22023';
  end if;
  update public.staff set locale = p_locale where id = app.current_staff_id();
end;
$$;

revoke all on function public.my_session() from public, anon;
revoke all on function public.set_my_locale(text) from public, anon;
grant execute on function public.my_session() to authenticated;
grant execute on function public.set_my_locale(text) to authenticated;

commit;

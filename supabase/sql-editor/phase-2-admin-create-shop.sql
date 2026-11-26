-- ملف مُولَّد تلقائياً بـ scripts/bundle-migrations.mjs — لا تعدّله يدوياً.
-- الملفات: 20261126000012_admin_create_shop.sql … 20261126000012_admin_create_shop.sql (1)
-- طريقة الاستعمال: انسخ الملف كاملاً والصقه في Supabase ← SQL Editor ← Run.
-- كله في transaction واحدة: إن ظهر خطأ لا يُطبَّق أي شيء.

begin;

-- ============================================================
-- 20261126000012_admin_create_shop.sql
-- ============================================================
-- المرحلة 2 — لوحة Mauri-Alpha (الجزء الأدنى): إنشاء محل وقائمة المحلات.
-- المرجع: القسم 2.1، 2.17، 4، و11.

-- إنشاء محل ومالكه في transaction واحدة. تستدعيها Edge Function «admin-create-shop» فقط
-- (بمفتاح service role) بعد أن تُنشئ حساب المالك في Supabase Auth بكلمته المؤقتة.
-- كلمة المرور لا تصل إلى هنا أبداً.
create function public.admin_create_shop(
  p_admin_id      uuid,
  p_owner_user_id uuid,
  p_name          text,
  p_login_code    text,
  p_owner_name    text,
  p_owner_phone   text,
  p_city          text,
  p_trial_days    integer,
  p_monthly_price integer
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_shop_id uuid;
  v_code    text := lower(btrim(coalesce(p_login_code, '')));
  v_name    text := btrim(coalesce(p_name, ''));
  v_owner   text := btrim(coalesce(p_owner_name, ''));
  v_phone   text := btrim(coalesce(p_owner_phone, ''));
  v_city    text := nullif(btrim(coalesce(p_city, '')), '');
begin
  if not exists (select 1 from public.platform_admins a where a.user_id = p_admin_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if v_name = '' then
    raise exception 'invalid_shop_name' using errcode = '22023';
  end if;
  -- حروف لاتينية صغيرة وأرقام، من 3 إلى 20 (القسم 11).
  if v_code !~ '^[a-z0-9]{3,20}$' then
    raise exception 'invalid_login_code' using errcode = '22023';
  end if;
  if v_owner = '' then
    raise exception 'invalid_owner_name' using errcode = '22023';
  end if;
  -- 8 أرقام كما يُكتب في موريتانيا؛ 222 يُضاف تلقائياً عند التواصل (القسم 11).
  if v_phone !~ '^[0-9]{8}$' then
    raise exception 'invalid_owner_phone' using errcode = '22023';
  end if;
  if p_trial_days is null or p_trial_days < 0 then
    raise exception 'invalid_trial_days' using errcode = '22023';
  end if;
  if p_monthly_price is null or p_monthly_price < 0 then
    raise exception 'invalid_monthly_price' using errcode = '22023';
  end if;
  if exists (select 1 from public.shops s where s.login_code = v_code) then
    raise exception 'login_code_taken' using errcode = '23505';
  end if;
  if exists (select 1 from public.staff s where s.id = p_owner_user_id) then
    raise exception 'owner_already_assigned' using errcode = '23505';
  end if;

  insert into public.shops (name, login_code, owner_name, owner_phone, city, status, trial_ends_at, monthly_price)
  values (v_name, v_code, v_owner, v_phone, v_city, 'trial', now() + make_interval(days => p_trial_days), p_monthly_price)
  returning id into v_shop_id;
  -- القوائم الافتراضية تُنشأ تلقائياً (trigger shops_create_defaults).

  -- المالك يُجبَر على تغيير كلمته المؤقتة عند أول دخول (القسم 2.1).
  insert into public.staff (id, shop_id, display_name, role, must_change_password)
  values (p_owner_user_id, v_shop_id, v_owner, 'owner', true);

  -- كل عملية في اللوحة تُسجَّل (القسم 2.17). بلا كلمة المرور.
  insert into public.admin_audit_log (admin_id, action, shop_id, details)
  values (p_admin_id, 'create_shop', v_shop_id, jsonb_build_object(
    'name', v_name,
    'login_code', v_code,
    'owner_name', v_owner,
    'owner_phone', v_phone,
    'city', v_city,
    'trial_days', p_trial_days,
    'monthly_price', p_monthly_price
  ));

  return v_shop_id;
end;
$$;

revoke all on function public.admin_create_shop(uuid, uuid, text, text, text, text, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.admin_create_shop(uuid, uuid, text, text, text, text, text, integer, integer)
  to service_role;

-- قائمة المحلات للوحة: بيانات الاشتراك فقط، بلا مبالغ بيع ولا زبائن (القسم 2.17 و11).
-- الحالة محسوبة من التواريخ، فلا تنتظر تحديث pg_cron.
create function public.admin_shops()
returns table (
  id            uuid,
  name          text,
  login_code    text,
  owner_name    text,
  owner_phone   text,
  city          text,
  status        public.shop_status,
  trial_ends_at timestamptz,
  paid_until    timestamptz,
  monthly_price integer,
  created_at    timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select s.id, s.name, s.login_code, s.owner_name, s.owner_phone, s.city,
           app.shop_effective_status(s.status, s.trial_ends_at, s.paid_until),
           s.trial_ends_at, s.paid_until, s.monthly_price, s.created_at
      from public.shops s
     order by s.created_at desc;
end;
$$;

revoke all on function public.admin_shops() from public, anon;
grant execute on function public.admin_shops() to authenticated;

commit;

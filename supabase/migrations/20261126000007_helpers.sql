-- المرحلة 1 — دوال مساعدة تستعملها قواعد RLS ودوال RPC.
-- كلها security definer حتى لا تتكرر قواعد RLS على staff عند استدعائها من داخل قاعدة أخرى.

-- البائع الحالي (النشط فقط). البائع الموقوف = لا أحد.
create function app.current_staff_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.staff s where s.id = auth.uid() and s.is_active;
$$;

-- محل المستخدم الحالي. null لغير البائعين (ومنهم Mauri-Alpha).
create function app.current_shop_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.shop_id from public.staff s where s.id = auth.uid() and s.is_active;
$$;

create function app.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins a where a.user_id = auth.uid());
$$;

-- الحالة الفعلية للمحل محسوبة من التواريخ، فلا يعتمد القفل على مهمة مجدولة.
-- (قرار صاحب المشروع، القسم 11 من المرجع.)
create function app.shop_effective_status(
  p_status public.shop_status,
  p_trial_ends_at timestamptz,
  p_paid_until timestamptz
) returns public.shop_status
language sql stable set search_path = '' as $$
  select case
    when p_status = 'suspended' then 'suspended'::public.shop_status
    when now() >= greatest(p_trial_ends_at, coalesce(p_paid_until, p_trial_ends_at)) then 'expired'::public.shop_status
    when p_paid_until is not null and p_paid_until > now() then 'active'::public.shop_status
    else 'trial'::public.shop_status
  end;
$$;

-- المحل المنتهي أو الموقوف: القراءة مسموحة، وكل كتابة مرفوضة (القسم 2.16 و5).
create function app.shop_is_writable(p_shop_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select app.shop_effective_status(s.status, s.trial_ends_at, s.paid_until) in ('trial', 'active')
    from public.shops s where s.id = p_shop_id
  ), false);
$$;

-- البدء = خرج المحل من وضع الإعداد.
create function app.shop_is_started(p_shop_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.started_at is not null from public.shops s where s.id = p_shop_id), false);
$$;

revoke all on function
  app.current_staff_id(),
  app.current_shop_id(),
  app.is_platform_admin(),
  app.shop_effective_status(public.shop_status, timestamptz, timestamptz),
  app.shop_is_writable(uuid),
  app.shop_is_started(uuid)
from public;

grant execute on function
  app.current_staff_id(),
  app.current_shop_id(),
  app.is_platform_admin(),
  app.shop_effective_status(public.shop_status, timestamptz, timestamptz),
  app.shop_is_writable(uuid),
  app.shop_is_started(uuid)
to authenticated, service_role;

-- تحديث عمود status للعرض فقط (القفل الفعلي من shop_effective_status).
create function app.refresh_shop_statuses() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
begin
  update public.shops s
     set status = app.shop_effective_status(s.status, s.trial_ends_at, s.paid_until)
   where s.status <> 'suspended'
     and s.status <> app.shop_effective_status(s.status, s.trial_ends_at, s.paid_until);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function app.refresh_shop_statuses() from public;
grant execute on function app.refresh_shop_statuses() to service_role;

-- جدولة كل ساعة عبر pg_cron إن كان متاحاً (متاح في Supabase).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('refresh-shop-statuses', '5 * * * *', 'select app.refresh_shop_statuses()');
  end if;
end;
$$;

-- رقم دعم Mauri-Alpha للشاشة المقفلة وتنبيه انتهاء الاشتراك (القسم 2.16).
create function public.platform_support_phone() returns text
language sql stable security definer set search_path = '' as $$
  select ps.support_phone from public.platform_settings ps where ps.id;
$$;
revoke all on function public.platform_support_phone() from public, anon;
grant execute on function public.platform_support_phone() to authenticated;

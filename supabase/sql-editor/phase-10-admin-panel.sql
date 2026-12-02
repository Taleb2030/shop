-- ملف مُولَّد تلقائياً بـ scripts/bundle-migrations.mjs — لا تعدّله يدوياً.
-- الملفات: 20261202000024_admin_panel.sql … 20261202000024_admin_panel.sql (1)
-- طريقة الاستعمال: انسخ الملف كاملاً والصقه في Supabase ← SQL Editor ← Run.
-- كله في transaction واحدة: إن ظهر خطأ لا يُطبَّق أي شيء.

begin;

-- ============================================================
-- 20261202000024_admin_panel.sql
-- ============================================================
-- المرحلة 10 — لوحة Mauri-Alpha كاملة: الرئيسية، والمحلات، والاشتراكات، والدعم، والموديلات، والإعدادات، والسجل.
-- المرجع: القسم 2.16، 2.17، 3.5، 5، 6، 11.2، 11.3، 11.4، و11.13.
-- يُلصق بعد المرحلة 9.
--
-- الخصوصية (القسم 2.17 و5): كل الدوال هنا تعيد حالات وأعداداً فقط، بلا مبالغ المحلات ولا أسماء زبائنها.
-- وكل عملية في اللوحة تُسجَّل في admin_audit_log (من، ماذا، متى، على أي محل).

-- ============================================================
-- 1) أدوات
-- ============================================================

create function app.require_platform_admin() returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return auth.uid();
end;
$$;
revoke all on function app.require_platform_admin() from public;
grant execute on function app.require_platform_admin() to authenticated;

-- للدوال التي تستدعيها Edge Functions بمفتاح service role: المستدعي الحقيقي يُمرَّر.
create function app.check_platform_admin(p_admin_id uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_admin_id is null or not exists (select 1 from public.platform_admins a where a.user_id = p_admin_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end;
$$;
revoke all on function app.check_platform_admin(uuid) from public;

-- ترتيب دقيق للسجل حتى داخل نفس الـ transaction.
alter table public.admin_audit_log alter column created_at set default clock_timestamp();

create function app.admin_log(p_admin_id uuid, p_action text, p_shop_id uuid, p_details jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.admin_audit_log (admin_id, action, shop_id, details)
  values (p_admin_id, p_action, p_shop_id, coalesce(p_details, '{}'::jsonb));
$$;
revoke all on function app.admin_log(uuid, text, uuid, jsonb) from public;

-- نهاية الاشتراك الحالية: آخر التاريخين (التجربة أو المدفوع).
create function app.shop_ends_at(p_trial_ends_at timestamptz, p_paid_until timestamptz) returns timestamptz
language sql immutable set search_path = '' as $$
  select greatest(p_trial_ends_at, coalesce(p_paid_until, p_trial_ends_at));
$$;
revoke all on function app.shop_ends_at(timestamptz, timestamptz) from public;

-- آخر نشاط (11.13): أحدث دخول أو أي عملية مسجلة في المحل.
create function app.shop_last_activity(p_shop_id uuid) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select greatest(
    (select max(s.last_login_at) from public.staff s where s.shop_id = p_shop_id),
    (select max(m.created_at) from public.stock_movements m where m.shop_id = p_shop_id),
    (select max(t.created_at) from public.transactions t where t.shop_id = p_shop_id),
    (select max(p.created_at) from public.phones p where p.shop_id = p_shop_id),
    (select max(c.created_at) from public.stock_counts c where c.shop_id = p_shop_id)
  );
$$;
revoke all on function app.shop_last_activity(uuid) from public;

create index if not exists stock_movements_shop_created_idx on public.stock_movements (shop_id, created_at desc);
create index if not exists transactions_shop_created_idx on public.transactions (shop_id, created_at desc);

-- ============================================================
-- 2) قائمة المحلات والرئيسية
-- ============================================================

-- القائمة تُستبدل لتضيف: نهاية الاشتراك، وآخر نشاط، وعدد البائعين، وطلب الحذف.
drop function public.admin_shops();
create function public.admin_shops()
returns table (
  id                    uuid,
  name                  text,
  login_code            text,
  owner_name            text,
  owner_phone           text,
  city                  text,
  status                public.shop_status,
  trial_ends_at         timestamptz,
  paid_until            timestamptz,
  ends_at               timestamptz,
  monthly_price         integer,
  created_at            timestamptz,
  started               boolean,
  staff_count           integer,
  last_activity         timestamptz,
  deletion_requested_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_platform_admin();
  return query
    select s.id, s.name, s.login_code, s.owner_name, s.owner_phone, s.city,
           app.shop_effective_status(s.status, s.trial_ends_at, s.paid_until),
           s.trial_ends_at, s.paid_until, app.shop_ends_at(s.trial_ends_at, s.paid_until),
           s.monthly_price, s.created_at, s.started_at is not null,
           (select count(*)::integer from public.staff st where st.shop_id = s.id and st.is_active and st.role = 'employee'),
           app.shop_last_activity(s.id),
           s.deletion_requested_at
      from public.shops s
     order by s.created_at desc;
end;
$$;
revoke all on function public.admin_shops() from public, anon;
grant execute on function public.admin_shops() to authenticated;

-- الرئيسية: البطاقات الخمس (القسم 2.17).
-- «ينتهي هذا الأسبوع» و«الخاملة» للمحلات في التجربة أو النشطة فقط (المنتهي والموقوف لهما بطاقتهما).
create function public.admin_dashboard() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_month timestamptz := date_trunc('month', now());
begin
  perform app.require_platform_admin();
  return (
    with list as (
      select s.id, s.name, s.login_code, s.owner_name, s.owner_phone, s.monthly_price, s.created_at,
             app.shop_effective_status(s.status, s.trial_ends_at, s.paid_until) as status,
             app.shop_ends_at(s.trial_ends_at, s.paid_until) as ends_at,
             app.shop_last_activity(s.id) as last_activity
        from public.shops s
    )
    select jsonb_build_object(
      'by_status', jsonb_build_object(
        'active', (select count(*) from list where status = 'active'),
        'trial', (select count(*) from list where status = 'trial'),
        'expired', (select count(*) from list where status = 'expired'),
        'suspended', (select count(*) from list where status = 'suspended')),
      'expiring', coalesce((
        select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'owner_name', l.owner_name,
                                            'owner_phone', l.owner_phone, 'monthly_price', l.monthly_price,
                                            'ends_at', l.ends_at, 'status', l.status) order by l.ends_at)
          from list l
         where l.status in ('trial', 'active') and l.ends_at <= now() + interval '7 days'
      ), '[]'::jsonb),
      'revenue_month', (select coalesce(sum(p.amount), 0) from public.subscription_payments p where p.paid_at >= v_month),
      'payments_month', (select count(*) from public.subscription_payments p where p.paid_at >= v_month),
      'new_month', coalesce((
        select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'created_at', l.created_at, 'status', l.status)
                         order by l.created_at desc)
          from list l where l.created_at >= v_month
      ), '[]'::jsonb),
      'idle', coalesce((
        select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'owner_name', l.owner_name,
                                            'owner_phone', l.owner_phone, 'last_activity', l.last_activity,
                                            'status', l.status) order by l.last_activity nulls first)
          from list l
         where l.status in ('trial', 'active')
           and (l.last_activity is null or l.last_activity < now() - interval '7 days')
      ), '[]'::jsonb)
    )
  );
end;
$$;

-- ============================================================
-- 3) صفحة المحل
-- ============================================================

-- البيانات، والاشتراك ودفعاته، والنشاط (أعداد فقط، 11.13)، والمستخدمون لأدوات الدعم.
create function public.admin_shop(p_shop_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_shop  public.shops%rowtype;
  v_month timestamptz := date_trunc('month', now());
begin
  perform app.require_platform_admin();
  select * into v_shop from public.shops s where s.id = p_shop_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'shop', jsonb_build_object(
      'id', v_shop.id, 'name', v_shop.name, 'login_code', v_shop.login_code,
      'owner_name', v_shop.owner_name, 'owner_phone', v_shop.owner_phone, 'city', v_shop.city,
      'status', app.shop_effective_status(v_shop.status, v_shop.trial_ends_at, v_shop.paid_until),
      'trial_ends_at', v_shop.trial_ends_at, 'paid_until', v_shop.paid_until,
      'ends_at', app.shop_ends_at(v_shop.trial_ends_at, v_shop.paid_until),
      'monthly_price', v_shop.monthly_price, 'suspended_reason', v_shop.suspended_reason,
      'started_at', v_shop.started_at, 'created_at', v_shop.created_at,
      'deletion_requested_at', v_shop.deletion_requested_at),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'amount', p.amount, 'method', p.method, 'months', p.months,
                                          'paid_at', p.paid_at, 'note', p.note) order by p.paid_at desc)
        from public.subscription_payments p where p.shop_id = v_shop.id
    ), '[]'::jsonb),
    'activity', jsonb_build_object(
      'sales_this_month', (select count(*) from public.sales s
                            where s.shop_id = v_shop.id and s.status <> 'voided' and s.sold_at >= v_month),
      'sales_last_month', (select count(*) from public.sales s
                            where s.shop_id = v_shop.id and s.status <> 'voided'
                              and s.sold_at >= v_month - interval '1 month' and s.sold_at < v_month),
      'active_staff', (select count(*) from public.staff st where st.shop_id = v_shop.id and st.is_active and st.role = 'employee'),
      'phones_in_stock', (select count(*) from public.phones p where p.shop_id = v_shop.id and p.status = 'in_stock'),
      'started', v_shop.started_at is not null,
      'last_activity', app.shop_last_activity(v_shop.id)),
    'staff', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', st.id, 'display_name', st.display_name, 'role', st.role, 'is_active', st.is_active,
               'last_login_at', st.last_login_at, 'has_device', st.active_device_id is not null,
               'device_at', st.active_device_at, 'must_change_password', st.must_change_password,
               'locked_until', case when st.locked_until > now() then st.locked_until end
             ) order by (st.role = 'owner') desc, st.is_active desc, st.display_name)
        from public.staff st where st.shop_id = v_shop.id
    ), '[]'::jsonb)
  );
end;
$$;

-- تعديل بيانات المحل (11.13): الاسم، واسم المالك، وهاتفه، والمدينة، والسعر. رمز الدخول لا يتغير.
create function public.admin_update_shop(
  p_shop_id uuid, p_name text, p_owner_name text, p_owner_phone text, p_city text, p_monthly_price integer
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := app.require_platform_admin();
  v_old   public.shops%rowtype;
  v_name  text := btrim(coalesce(p_name, ''));
  v_owner text := btrim(coalesce(p_owner_name, ''));
  v_phone text := btrim(coalesce(p_owner_phone, ''));
  v_city  text := nullif(btrim(coalesce(p_city, '')), '');
begin
  select * into v_old from public.shops s where s.id = p_shop_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_name = '' then
    raise exception 'invalid_shop_name' using errcode = '22023';
  end if;
  if v_owner = '' then
    raise exception 'invalid_owner_name' using errcode = '22023';
  end if;
  if v_phone !~ '^[0-9]{8}$' then
    raise exception 'invalid_owner_phone' using errcode = '22023';
  end if;
  if p_monthly_price is null or p_monthly_price < 0 then
    raise exception 'invalid_monthly_price' using errcode = '22023';
  end if;

  update public.shops
     set name = v_name, owner_name = v_owner, owner_phone = v_phone, city = v_city, monthly_price = p_monthly_price
   where id = p_shop_id;

  perform app.admin_log(v_admin, 'update_shop', p_shop_id, jsonb_build_object(
    'before', jsonb_build_object('name', v_old.name, 'owner_name', v_old.owner_name, 'owner_phone', v_old.owner_phone,
                                 'city', v_old.city, 'monthly_price', v_old.monthly_price),
    'after', jsonb_build_object('name', v_name, 'owner_name', v_owner, 'owner_phone', v_phone,
                                'city', v_city, 'monthly_price', p_monthly_price)));
end;
$$;

-- ============================================================
-- 4) الاشتراك (القسم 2.16، 11.13)
-- ============================================================

-- تسجيل دفعة يمدد الاشتراك تلقائياً: الأشهر تبدأ من آخر تاريخ نهاية إن لم يأتِ بعد، وإلا فمن اليوم.
create function public.admin_record_payment(
  p_shop_id uuid, p_amount integer, p_months integer, p_method text, p_note text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin  uuid := app.require_platform_admin();
  v_shop   public.shops%rowtype;
  v_old    timestamptz;
  v_until  timestamptz;
  v_id     uuid;
begin
  select * into v_shop from public.shops s where s.id = p_shop_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_months is null or p_months < 1 or p_months > 36 then
    raise exception 'invalid_months' using errcode = '22023';
  end if;
  if p_method is null or p_method not in ('cash', 'bankily', 'masrvi', 'sedad', 'other') then
    raise exception 'invalid_method' using errcode = '22023';
  end if;

  v_old := app.shop_ends_at(v_shop.trial_ends_at, v_shop.paid_until);
  v_until := greatest(now(), v_old) + make_interval(months => p_months);

  insert into public.subscription_payments (shop_id, amount, method, months, note, recorded_by)
  values (v_shop.id, p_amount, p_method, p_months, nullif(btrim(coalesce(p_note, '')), ''), v_admin)
  returning id into v_id;

  update public.shops
     set paid_until = v_until,
         status = case when status = 'suspended' then status
                       else app.shop_effective_status(status, trial_ends_at, v_until) end
   where id = v_shop.id;

  perform app.admin_log(v_admin, 'record_payment', v_shop.id, jsonb_build_object(
    'payment_id', v_id, 'amount', p_amount, 'months', p_months, 'method', p_method,
    'ends_before', v_old, 'ends_after', v_until));

  return jsonb_build_object('payment_id', v_id, 'paid_until', v_until);
end;
$$;

-- إيقاف المحل يدوياً مع ذكر السبب، وإعادة تفعيله (الحالة بعدها من التواريخ).
create function public.admin_suspend_shop(p_shop_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin  uuid := app.require_platform_admin();
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if v_reason is null then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  update public.shops set status = 'suspended', suspended_reason = v_reason where id = p_shop_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  perform app.admin_log(v_admin, 'suspend_shop', p_shop_id, jsonb_build_object('reason', v_reason));
end;
$$;

create function public.admin_reactivate_shop(p_shop_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := app.require_platform_admin();
begin
  update public.shops
     set status = app.shop_effective_status('trial', trial_ends_at, paid_until), suspended_reason = null
   where id = p_shop_id and status = 'suspended';
  if not found then
    raise exception 'not_suspended' using errcode = '22023';
  end if;
  perform app.admin_log(v_admin, 'reactivate_shop', p_shop_id, '{}'::jsonb);
end;
$$;

-- ============================================================
-- 5) أدوات الدعم
-- ============================================================

-- فك قفل الجهاز النشط لشخص محدد (11.4)، ومعه قفل المحاولات الخاطئة (11.13).
create function public.admin_release_device(p_staff_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := app.require_platform_admin();
  v_staff public.staff%rowtype;
begin
  select * into v_staff from public.staff s where s.id = p_staff_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  update public.staff
     set active_device_id = null, active_device_at = null, failed_login_count = 0, locked_until = null
   where id = v_staff.id;
  perform app.admin_log(v_admin, 'release_device', v_staff.shop_id,
                        jsonb_build_object('staff_id', v_staff.id, 'staff_name', v_staff.display_name, 'role', v_staff.role));
end;
$$;

-- إعادة تعيين كلمة مرور المالك: Edge Function «admin-reset-owner-password» تغيّر الكلمة في Auth
-- (فيزيل الـ trigger العلامة)، ثم هذه الدالة تعيد العلامة وتُخرج المالك من جهازه (11.4). service role فقط.
create function public.admin_finish_owner_reset(p_admin_id uuid, p_shop_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_owner public.staff%rowtype;
begin
  perform app.check_platform_admin(p_admin_id);
  select * into v_owner from public.staff s where s.shop_id = p_shop_id and s.role = 'owner' for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  update public.staff
     set must_change_password = true, active_device_id = null, active_device_at = null,
         failed_login_count = 0, locked_until = null
   where id = v_owner.id;
  perform app.admin_log(p_admin_id, 'reset_owner_password', p_shop_id,
                        jsonb_build_object('staff_id', v_owner.id, 'staff_name', v_owner.display_name));
  return v_owner.id;
end;
$$;

-- مالك المحل (لـ Edge Function قبل تغيير كلمته). service role فقط.
create function public.admin_shop_owner(p_admin_id uuid, p_shop_id uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform app.check_platform_admin(p_admin_id);
  select s.id into v_id from public.staff s where s.shop_id = p_shop_id and s.role = 'owner';
  if v_id is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return v_id;
end;
$$;

-- ============================================================
-- 6) الحذف النهائي (القسم 2.16، 11.13)
-- ============================================================

-- الخطوة 1: «المالك طلب الحذف» بتاريخه، أو إلغاء الطلب.
create function public.admin_set_deletion_request(p_shop_id uuid, p_requested boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := app.require_platform_admin();
begin
  update public.shops
     set deletion_requested_at = case when coalesce(p_requested, false) then coalesce(deletion_requested_at, now()) end
   where id = p_shop_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  perform app.admin_log(v_admin, case when coalesce(p_requested, false) then 'deletion_requested' else 'deletion_request_cancelled' end,
                        p_shop_id, '{}'::jsonb);
end;
$$;

-- الخطوة 2 (Edge Function «admin-delete-shop»، service role): بعد طلب المالك، وتأكيد نسخة Excel، وكتابة رمز المحل.
-- يُحذف المحل وكل بياناته (cascade). دفعات الاشتراك والسجل تبقى (11.2). تعيد معرّفات حسابات المستخدمين
-- لتحذفها الـ Edge Function من Auth.
create function public.admin_delete_shop(p_admin_id uuid, p_shop_id uuid, p_login_code text, p_owner_has_export boolean)
returns uuid[]
language plpgsql security definer set search_path = '' as $$
declare
  v_shop  public.shops%rowtype;
  v_users uuid[];
begin
  perform app.check_platform_admin(p_admin_id);
  select * into v_shop from public.shops s where s.id = p_shop_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_shop.deletion_requested_at is null then
    raise exception 'deletion_not_requested' using errcode = '22023';
  end if;
  if not coalesce(p_owner_has_export, false) then
    raise exception 'export_required' using errcode = '22023';
  end if;
  if lower(btrim(coalesce(p_login_code, ''))) <> v_shop.login_code then
    raise exception 'login_code_mismatch' using errcode = '22023';
  end if;

  select coalesce(array_agg(s.id), '{}') into v_users from public.staff s where s.shop_id = v_shop.id;

  perform app.admin_log(p_admin_id, 'delete_shop', v_shop.id, jsonb_build_object(
    'name', v_shop.name, 'login_code', v_shop.login_code, 'owner_name', v_shop.owner_name,
    'owner_phone', v_shop.owner_phone, 'deletion_requested_at', v_shop.deletion_requested_at,
    'users', cardinality(v_users)));

  delete from public.shops where id = v_shop.id;
  return v_users;
end;
$$;

-- ============================================================
-- 7) الموديلات (القسم 2.4، 2.17، 11.8)
-- ============================================================

-- «أضافتها المحلات»: كل موديل مع عدد المحلات التي أضافته (أعداد فقط)، وهل هو في القائمة العامة.
create function public.admin_shop_models() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_platform_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'brand', x.brand, 'name', x.name, 'storage', x.storage, 'shops', x.shops,
             'in_global', exists (select 1 from public.models g
                                   where g.shop_id is null and lower(g.brand) = lower(x.brand)
                                     and lower(g.name) = lower(x.name) and upper(g.storage) = upper(x.storage))
           ) order by x.shops desc, x.brand, x.name, x.storage)
      from (
        select min(m.brand) as brand, min(m.name) as name, upper(min(m.storage)) as storage,
               count(distinct m.shop_id)::integer as shops
          from public.models m
         where m.shop_id is not null
         group by lower(m.brand), lower(m.name), upper(m.storage)
      ) x
  ), '[]'::jsonb);
end;
$$;

-- «انقل إلى القائمة العامة»: يُنشأ موديل عام بنفس الاسم. نسخ المحلات تبقى كما هي ولا تُدمج (القسم 2.4).
create function public.admin_promote_model(p_brand text, p_name text, p_storage text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_admin   uuid := app.require_platform_admin();
  v_brand   text := btrim(coalesce(p_brand, ''));
  v_name    text := btrim(coalesce(p_name, ''));
  v_storage text := upper(btrim(coalesce(p_storage, '')));
  v_id      uuid;
begin
  if not exists (select 1 from public.models m
                  where m.shop_id is not null and lower(m.brand) = lower(v_brand)
                    and lower(m.name) = lower(v_name) and upper(m.storage) = v_storage) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.models g
              where g.shop_id is null and lower(g.brand) = lower(v_brand)
                and lower(g.name) = lower(v_name) and upper(g.storage) = v_storage) then
    raise exception 'model_exists' using errcode = '23505';
  end if;
  insert into public.models (shop_id, brand, name, storage) values (null, v_brand, v_name, v_storage)
  returning id into v_id;
  perform app.admin_log(v_admin, 'promote_model', null,
                        jsonb_build_object('model_id', v_id, 'brand', v_brand, 'name', v_name, 'storage', v_storage));
  return v_id;
end;
$$;

-- إضافة موديل عام (p_id = null) أو تعديله.
create function public.admin_save_model(p_id uuid, p_brand text, p_name text, p_storage text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_admin   uuid := app.require_platform_admin();
  v_brand   text := btrim(coalesce(p_brand, ''));
  v_name    text := btrim(coalesce(p_name, ''));
  v_storage text := upper(btrim(coalesce(p_storage, '')));
  v_old     public.models%rowtype;
  v_id      uuid;
begin
  if v_brand = '' or v_name = '' or v_storage = '' then
    raise exception 'model_fields_required' using errcode = '22023';
  end if;
  if exists (select 1 from public.models g
              where g.shop_id is null and lower(g.brand) = lower(v_brand) and lower(g.name) = lower(v_name)
                and upper(g.storage) = v_storage and g.id is distinct from p_id) then
    raise exception 'model_exists' using errcode = '23505';
  end if;

  if p_id is null then
    insert into public.models (shop_id, brand, name, storage) values (null, v_brand, v_name, v_storage)
    returning id into v_id;
    perform app.admin_log(v_admin, 'add_model', null,
                          jsonb_build_object('model_id', v_id, 'brand', v_brand, 'name', v_name, 'storage', v_storage));
  else
    select * into v_old from public.models m where m.id = p_id and m.shop_id is null for update;
    if not found then
      raise exception 'not_found' using errcode = 'P0002';
    end if;
    update public.models set brand = v_brand, name = v_name, storage = v_storage where id = p_id;
    v_id := p_id;
    perform app.admin_log(v_admin, 'edit_model', null, jsonb_build_object(
      'model_id', v_id,
      'before', jsonb_build_object('brand', v_old.brand, 'name', v_old.name, 'storage', v_old.storage),
      'after', jsonb_build_object('brand', v_brand, 'name', v_name, 'storage', v_storage)));
  end if;
  return v_id;
end;
$$;

-- إخفاء موديل عام وإظهاره: المخفي لا يظهر في الإدخال الجديد، والهواتف الموجودة تبقى.
create function public.admin_set_model_active(p_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := app.require_platform_admin();
  v_model public.models%rowtype;
begin
  update public.models set is_active = coalesce(p_active, true)
   where id = p_id and shop_id is null
  returning * into v_model;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  perform app.admin_log(v_admin, case when v_model.is_active then 'show_model' else 'hide_model' end, null,
                        jsonb_build_object('model_id', v_model.id, 'brand', v_model.brand, 'name', v_model.name,
                                           'storage', v_model.storage));
end;
$$;

-- ============================================================
-- 8) الإعدادات والسجل
-- ============================================================

-- السعر الافتراضي، ومدة التجربة الافتراضية، ورقم الدعم (8 أرقام، القسم 11.3).
create function public.admin_update_settings(p_monthly_price integer, p_trial_days integer, p_support_phone text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := app.require_platform_admin();
  v_old   public.platform_settings%rowtype;
  v_phone text := nullif(btrim(coalesce(p_support_phone, '')), '');
begin
  if p_monthly_price is not null and p_monthly_price < 0 then
    raise exception 'invalid_monthly_price' using errcode = '22023';
  end if;
  if p_trial_days is not null and p_trial_days < 0 then
    raise exception 'invalid_trial_days' using errcode = '22023';
  end if;
  if v_phone is not null and v_phone !~ '^[0-9]{8}$' then
    raise exception 'invalid_support_phone' using errcode = '22023';
  end if;
  select * into v_old from public.platform_settings ps where ps.id for update;
  update public.platform_settings
     set default_monthly_price = p_monthly_price, default_trial_days = p_trial_days,
         support_phone = v_phone, updated_at = now()
   where id;
  perform app.admin_log(v_admin, 'update_settings', null, jsonb_build_object(
    'before', jsonb_build_object('default_monthly_price', v_old.default_monthly_price,
                                 'default_trial_days', v_old.default_trial_days, 'support_phone', v_old.support_phone),
    'after', jsonb_build_object('default_monthly_price', p_monthly_price,
                                'default_trial_days', p_trial_days, 'support_phone', v_phone)));
end;
$$;

-- سجل العمليات: من، وماذا، ومتى، وعلى أي محل. اسم المحل من السجل نفسه إن حُذف المحل.
create function public.admin_audit(p_shop_id uuid default null, p_limit integer default 300) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_platform_admin();
  return coalesce((
    select jsonb_agg(x.j order by x.created_at desc) from (
      select l.created_at, jsonb_build_object(
               'id', l.id, 'created_at', l.created_at, 'action', l.action, 'shop_id', l.shop_id,
               'shop_name', coalesce(s.name, l.details ->> 'name'),
               'shop_deleted', l.shop_id is not null and s.id is null,
               'admin_email', u.email, 'details', l.details) as j
        from public.admin_audit_log l
        left join public.shops s on s.id = l.shop_id
        left join auth.users u on u.id = l.admin_id
       where p_shop_id is null or l.shop_id = p_shop_id
       order by l.created_at desc
       limit least(greatest(coalesce(p_limit, 300), 1), 1000)
    ) x
  ), '[]'::jsonb);
end;
$$;

-- ============================================================
-- 9) الصلاحيات
-- ============================================================

do $$
declare
  f text;
begin
  -- للوحة (مستخدم مسجّل؛ كل دالة تتحقق أنه من Mauri-Alpha)
  foreach f in array array[
    'public.admin_dashboard()',
    'public.admin_shop(uuid)',
    'public.admin_update_shop(uuid, text, text, text, text, integer)',
    'public.admin_record_payment(uuid, integer, integer, text, text)',
    'public.admin_suspend_shop(uuid, text)',
    'public.admin_reactivate_shop(uuid)',
    'public.admin_release_device(uuid)',
    'public.admin_set_deletion_request(uuid, boolean)',
    'public.admin_shop_models()',
    'public.admin_promote_model(text, text, text)',
    'public.admin_save_model(uuid, text, text, text)',
    'public.admin_set_model_active(uuid, boolean)',
    'public.admin_update_settings(integer, integer, text)',
    'public.admin_audit(uuid, integer)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;

  -- لـ Edge Functions فقط (service role)
  foreach f in array array[
    'public.admin_finish_owner_reset(uuid, uuid)',
    'public.admin_shop_owner(uuid, uuid)',
    'public.admin_delete_shop(uuid, uuid, text, boolean)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

commit;

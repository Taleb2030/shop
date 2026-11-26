-- المرحلة 1 — دالة الصلاحيات المركزية can(staff, action). المرجع: القسم 2.2.
--
-- كل فحص صلاحية يمر من هنا. نسخة مطابقة للواجهة في packages/core/src/permissions.ts،
-- واختبار supabase/tests يتأكد أن النسختين متطابقتان. أي تعديل هنا يُعدَّل هناك.
--
-- can() تجيب فقط عن «هل يحق لهذا الشخص؟». قفل المحل ووضع الإعداد يُفحصان بدوال منفصلة
-- (app.require و app.require_started و app.require_setup_mode)، كما يفصلهما القسم 4.

-- قائمة كل الإجراءات المعروفة. اسم غير موجود هنا = خطأ برمجي.
create function app.all_actions() returns text[]
language sql immutable set search_path = '' as $$
  select array[
    -- المالك والبائع
    'sell',                  -- البيع بكل طرق الدفع ومنها الدين
    'record_expense',        -- تسجيل مصروف
    'record_service',        -- تسجيل خدمة
    'record_debt_payment',   -- تسجيل سداد دين
    'process_return',        -- الإرجاع
    'receive_stock',         -- إضافة هواتف وإكسسوارات للمخزون، وإضافة موديل خاص ينقص
    'view_suggested_price',  -- رؤية سعر البيع المقترح
    'create_customer',       -- حفظ زبون جديد
    'stock_count',           -- الجرد
    -- حسب صلاحيات البائع
    'view_cost',             -- رؤية سعر التكلفة وإدخاله (can_see_cost)
    'buy_used',              -- شراء مستعمل / قبول مبادلة (can_buy_used)
    -- حسب السياق
    'add_opening_debt',      -- البائع: في وضع الإعداد فقط. المالك: دائماً
    'void',                  -- البائع: عملياته هو فقط خلال 15 دقيقة. المالك: أي عملية
    -- المالك فقط
    'stock_purchase',        -- دفع ثمن البضاعة للمورد
    'record_loan',           -- سلفة نقدية
    'set_suggested_price',   -- وضع سعر البيع المقترح
    'edit_cost',             -- تعديل التكلفة
    'edit_setup_product',    -- تعديل/حذف منتج في وضع الإعداد (المالك فقط، القسم 11)
    'view_reports',          -- تقارير الأرباح والأرصدة
    'reconcile',             -- المطابقة
    'owner_money_move',      -- تحويل بين الطرق / سحب / إيداع المالك
    'manage_staff',          -- إدارة البائعين وصلاحياتهم
    'manage_settings',       -- طرق الدفع، وتصنيفات المصروفات، والموديلات الخاصة، ومدة تأخر الدين
    'start_shop',            -- «ابدأ العمل» وأرصدة البداية
    'export_data',           -- التصدير إلى Excel
    'view_audit_lists'       -- قوائم المرتجعات والإلغاءات وتعديلات التكلفة والجرد
  ]::text[];
$$;

-- مدة إلغاء البائع لعملياته (القسم 2.12).
create function app.void_window() returns interval
language sql immutable set search_path = '' as $$ select interval '15 minutes' $$;

-- p_ctx لإجراء void: {"created_by": uuid, "created_at": timestamptz}
create function app.can(p_staff_id uuid, p_action text, p_ctx jsonb default '{}'::jsonb)
returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_staff      public.staff%rowtype;
  v_created_at timestamptz;
begin
  if p_action is null or not (p_action = any (app.all_actions())) then
    raise exception 'unknown_action: %', p_action using errcode = '22023';
  end if;

  select * into v_staff from public.staff s where s.id = p_staff_id;
  if not found or not v_staff.is_active then
    return false;
  end if;

  if v_staff.role = 'owner' then
    return true;
  end if;

  -- البائع
  case p_action
    when 'sell', 'record_expense', 'record_service', 'record_debt_payment', 'process_return',
         'receive_stock', 'view_suggested_price', 'create_customer', 'stock_count' then
      return true;

    when 'view_cost' then
      return v_staff.can_see_cost;

    when 'buy_used' then
      return v_staff.can_buy_used;

    when 'add_opening_debt' then
      return not app.shop_is_started(v_staff.shop_id);

    when 'void' then
      v_created_at := (p_ctx ->> 'created_at')::timestamptz;
      return (p_ctx ->> 'created_by')::uuid = v_staff.id
         and v_created_at is not null
         and now() - v_created_at <= app.void_window();

    else
      return false;
  end case;
end;
$$;

-- يتحقق من: مستخدم نشط + المحل غير مقفل + الصلاحية. يعيد صف البائع أو يرفع خطأ.
-- رسائل الأخطاء مفاتيح ترجمة تعرضها الواجهة.
create function app.require(p_action text, p_ctx jsonb default '{}'::jsonb)
returns public.staff
language plpgsql stable security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
begin
  select * into v_staff from public.staff s where s.id = auth.uid() and s.is_active;
  if not found then
    raise exception 'not_authenticated' using errcode = '42501';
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

create function app.require_started(p_shop_id uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.shop_is_started(p_shop_id) then
    raise exception 'shop_not_started' using errcode = 'P0001';
  end if;
end;
$$;

create function app.require_setup_mode(p_shop_id uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if app.shop_is_started(p_shop_id) then
    raise exception 'shop_already_started' using errcode = 'P0001';
  end if;
end;
$$;

revoke all on function
  app.all_actions(),
  app.void_window(),
  app.can(uuid, text, jsonb),
  app.require(text, jsonb),
  app.require_started(uuid),
  app.require_setup_mode(uuid)
from public;

grant execute on function
  app.all_actions(),
  app.void_window(),
  app.can(uuid, text, jsonb),
  app.require(text, jsonb),
  app.require_started(uuid),
  app.require_setup_mode(uuid)
to authenticated, service_role;

-- نسخة API للمستخدم الحالي فقط (لا يستطيع أحد السؤال عن صلاحيات غيره).
create function public.can(p_action text, p_ctx jsonb default '{}'::jsonb) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.can(auth.uid(), p_action, p_ctx);
$$;
revoke all on function public.can(text, jsonb) from public, anon;
grant execute on function public.can(text, jsonb) to authenticated;

-- ملف مُولَّد تلقائياً بـ scripts/bundle-migrations.mjs — لا تعدّله يدوياً.
-- الملفات: 20261202000023_settings.sql … 20261202000023_settings.sql (1)
-- طريقة الاستعمال: انسخ الملف كاملاً والصقه في Supabase ← SQL Editor ← Run.
-- كله في transaction واحدة: إن ظهر خطأ لا يُطبَّق أي شيء.

begin;

-- ============================================================
-- 20261202000023_settings.sql
-- ============================================================
-- المرحلة 9 — الإعدادات، والبائعون، والتصدير إلى Excel.
-- المرجع: القسم 2.1، 2.2، 2.8، 2.13، 2.16، 6 (الشاشة 12)، و11.12.
-- يُلصق بعد المرحلة 8.

-- ============================================================
-- 1) أدوات
-- ============================================================

-- اسم معروض: مسافات موحّدة، من 1 إلى 40 حرفاً.
create function app.clean_name(p_name text) returns text
language sql immutable set search_path = '' as $$
  select nullif(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), '');
$$;
revoke all on function app.clean_name(text) from public;
grant execute on function app.clean_name(text) to authenticated, service_role;

-- اسم البائع لا يتكرر داخل المحل، ويشمل الموقوفين، بلا فرق بين الحروف الكبيرة والصغيرة (11.12).
create function app.staff_name_taken(p_shop_id uuid, p_name text, p_except uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.staff s
     where s.shop_id = p_shop_id
       and lower(app.clean_name(s.display_name)) = lower(app.clean_name(p_name))
       and s.id is distinct from p_except
  );
$$;
revoke all on function app.staff_name_taken(uuid, text, uuid) from public;

create function app.valid_staff_name(p_shop_id uuid, p_name text, p_except uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_name text := app.clean_name(p_name);
begin
  if v_name is null or char_length(v_name) > 40 then
    raise exception 'invalid_staff_name' using errcode = '22023';
  end if;
  if app.staff_name_taken(p_shop_id, v_name, p_except) then
    raise exception 'staff_name_taken' using errcode = '23505';
  end if;
  return v_name;
end;
$$;
revoke all on function app.valid_staff_name(uuid, text, uuid) from public;

-- بائع (لا مالك) من نفس المحل.
create function app.shop_employee(p_shop_id uuid, p_staff_id uuid) returns public.staff
language plpgsql stable security definer set search_path = '' as $$
declare
  v_target public.staff%rowtype;
begin
  select * into v_target from public.staff s where s.id = p_staff_id and s.shop_id = p_shop_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_target.role <> 'employee' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return v_target;
end;
$$;
revoke all on function app.shop_employee(uuid, uuid) from public;

-- ============================================================
-- 2) البائعون (القسم 2.1، 2.2، 11.12)
-- ============================================================
-- إنشاء الحساب وإعادة تعيين كلمته يحتاجان مفتاح service role، فهما في Edge Functions
-- «create-staff» و«reset-staff-password». كل واحدة تتحقق أولاً بطلب من المالك نفسه
-- (الجهاز، وكلمة المرور، والمحل غير مقفل، والصلاحية)، ثم تُنهي العملية بدالة لـ service role فقط.

-- الخطوة 1 (المالك): الاسم صالح وغير مكرر. تعيد رمز المحل للبريد الداخلي.
create function public.prepare_create_staff(p_name text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
begin
  v_staff := app.require('manage_staff');
  perform app.valid_staff_name(v_staff.shop_id, p_name, null);
  return jsonb_build_object('login_code', (select s.login_code from public.shops s where s.id = v_staff.shop_id));
end;
$$;

-- الخطوة 2 (service role): حساب Auth أُنشئ؛ يُضاف بائعاً يُجبَر على تغيير كلمته المؤقتة.
create function public.finish_create_staff(
  p_owner_id     uuid,
  p_user_id      uuid,
  p_name         text,
  p_can_see_cost boolean,
  p_can_buy_used boolean
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_owner public.staff%rowtype;
  v_shop  public.shops%rowtype;
  v_name  text;
begin
  select * into v_owner from public.staff s where s.id = p_owner_id and s.is_active;
  if not found or not app.can(v_owner.id, 'manage_staff') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- قفل المحل: لا يُنشأ بائعان بنفس الاسم في نفس اللحظة
  select * into v_shop from public.shops s where s.id = v_owner.shop_id for update;
  if app.shop_effective_status(v_shop.status, v_shop.trial_ends_at, v_shop.paid_until) not in ('trial', 'active') then
    raise exception 'shop_locked' using errcode = '42501';
  end if;
  v_name := app.valid_staff_name(v_owner.shop_id, p_name, null);
  if exists (select 1 from public.staff s where s.id = p_user_id) then
    raise exception 'invalid_request' using errcode = '22023';
  end if;

  insert into public.staff (id, shop_id, display_name, role, can_see_cost, can_buy_used, must_change_password)
  values (p_user_id, v_owner.shop_id, v_name, 'employee',
          coalesce(p_can_see_cost, false), coalesce(p_can_buy_used, false), true);
  return p_user_id;
end;
$$;

-- إعادة تعيين كلمة البائع، الخطوة 1 (المالك).
create function public.prepare_reset_staff_password(p_staff_id uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
begin
  v_staff := app.require('manage_staff');
  perform app.shop_employee(v_staff.shop_id, p_staff_id);
end;
$$;

-- الخطوة 2 (service role): كلمة المرور تغيّرت في Auth (فأزال الـ trigger العلامة)؛
-- تُعاد العلامة، ويُخرَج البائع من جهازه، ويُصفَّر قفل الدخول (11.12).
create function public.finish_reset_staff_password(p_owner_id uuid, p_staff_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_owner public.staff%rowtype;
begin
  select * into v_owner from public.staff s where s.id = p_owner_id and s.is_active;
  if not found or not app.can(v_owner.id, 'manage_staff') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform app.shop_employee(v_owner.shop_id, p_staff_id);
  update public.staff
     set must_change_password = true,
         active_device_id = null, active_device_at = null,
         failed_login_count = 0, locked_until = null
   where id = p_staff_id;
end;
$$;

revoke all on function public.finish_create_staff(uuid, uuid, text, boolean, boolean) from public, anon, authenticated;
revoke all on function public.finish_reset_staff_password(uuid, uuid) from public, anon, authenticated;
grant execute on function public.finish_create_staff(uuid, uuid, text, boolean, boolean) to service_role;
grant execute on function public.finish_reset_staff_password(uuid, uuid) to service_role;

-- تعديل الاسم والصلاحيتين. المالك يغيّر اسمه هو أيضاً (11.12)، وصلاحيتاه لا تتغيران.
create function public.update_staff(p_staff_id uuid, p_name text, p_can_see_cost boolean, p_can_buy_used boolean)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_staff  public.staff%rowtype;
  v_target public.staff%rowtype;
  v_name   text;
begin
  v_staff := app.require('manage_staff');
  select * into v_target from public.staff s where s.id = p_staff_id and s.shop_id = v_staff.shop_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  perform 1 from public.shops s where s.id = v_staff.shop_id for update;
  v_name := app.valid_staff_name(v_staff.shop_id, p_name, v_target.id);

  if v_target.role = 'owner' then
    update public.staff set display_name = v_name where id = v_target.id;
  else
    update public.staff
       set display_name = v_name,
           can_see_cost = coalesce(p_can_see_cost, can_see_cost),
           can_buy_used = coalesce(p_can_buy_used, can_buy_used)
     where id = v_target.id;
  end if;
end;
$$;

-- إيقاف البائع (لا حذف أبداً، القسم 2.1) وإعادة تفعيله. الإيقاف يُخرجه فوراً من جهازه (11.12).
create function public.set_staff_active(p_staff_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
begin
  v_staff := app.require('manage_staff');
  perform app.shop_employee(v_staff.shop_id, p_staff_id);
  if p_active is null then
    raise exception 'invalid_request' using errcode = '22023';
  end if;
  if p_active then
    update public.staff set is_active = true where id = p_staff_id;
  else
    update public.staff
       set is_active = false, active_device_id = null, active_device_at = null
     where id = p_staff_id;
  end if;
end;
$$;

-- ============================================================
-- 3) إعدادات المحل
-- ============================================================

-- مدة تأخر الدين بلا موعد (القسم 2.10): من 1 إلى 365 يوماً.
create function public.set_debt_overdue_days(p_days integer) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
begin
  v_staff := app.require('manage_settings');
  if p_days is null or p_days < 1 or p_days > 365 then
    raise exception 'invalid_days' using errcode = '22023';
  end if;
  update public.shops set debt_overdue_days = p_days where id = v_staff.shop_id;
end;
$$;

-- ============================================================
-- 4) طرق الدفع وتصنيفات المصروفات (القسم 2.8، 2.13، 11.12)
-- ============================================================
-- الكتابة مباشرة في الجدولين (RLS للمالك، القسم 1 من المرحلة 1). هنا الحماية الإضافية.

-- «خصم من السلفة» و«رصيد الزبون» تلقائيتان ولا تُخفيان (11.12). «دين» و«هاتف مقابل» تُخفيان.
create or replace function app.protect_payment_methods() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    -- مسموح فقط ضمن الحذف النهائي للمحل نفسه (cascade، والمحل قد حُذف فعلاً).
    if old.is_system and exists (select 1 from public.shops s where s.id = old.shop_id) then
      raise exception 'system_payment_method_cannot_be_deleted' using errcode = 'P0001';
    end if;
    return old;
  end if;

  if new.shop_id <> old.shop_id or new.kind <> old.kind or new.is_system <> old.is_system
     or new.code is distinct from old.code then
    raise exception 'payment_method_identity_is_immutable' using errcode = 'P0001';
  end if;

  if new.opening_balance <> old.opening_balance and app.shop_is_started(old.shop_id) then
    raise exception 'opening_balance_locked' using errcode = 'P0001';
  end if;

  if not new.is_enabled and old.kind in ('loan_offset', 'customer_credit') then
    raise exception 'payment_method_cannot_be_hidden' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

-- الاسم: العنصر الافتراضي (code) يُترجَم إن بقي بلا اسم؛ غيره يحتاج اسماً (1–40 حرفاً).
create function app.normalize_setting_name() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.name := app.clean_name(new.name);
  if new.code is null and new.name is null then
    raise exception 'invalid_name' using errcode = '22023';
  end if;
  if char_length(coalesce(new.name, '')) > 40 then
    raise exception 'invalid_name' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function app.normalize_setting_name() from public;

create trigger payment_methods_name
  before insert or update of name on public.payment_methods
  for each row execute function app.normalize_setting_name();
create trigger expense_categories_name
  before insert or update of name on public.expense_categories
  for each row execute function app.normalize_setting_name();

-- طريقة مالية مخفية فيها رصيد: يستطيع المالك تحويله منها أو سحبه حتى يصير صفراً (11.12).
create function app.money_method_any(p_shop_id uuid, p_method_id uuid) returns public.payment_methods
language plpgsql stable security definer set search_path = '' as $$
declare
  v_method public.payment_methods%rowtype;
begin
  select * into v_method from public.payment_methods pm
   where pm.id = p_method_id and pm.shop_id = p_shop_id and pm.kind in ('cash', 'app');
  if not found then
    raise exception 'invalid_payment_method' using errcode = '22023';
  end if;
  return v_method;
end;
$$;
revoke all on function app.money_method_any(uuid, uuid) from public;
grant execute on function app.money_method_any(uuid, uuid) to authenticated, service_role;

-- حركات المالك: المصدر في التحويل والسحب قد يكون طريقة مخفية. الوجهة مفعّلة دائماً.
create or replace function public.owner_money_move(
  p_client_id   uuid,
  p_kind        text,
  p_amount      integer,
  p_from_method uuid,
  p_to_method   uuid,
  p_note        text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
  v_from  public.payment_methods%rowtype;
  v_to    public.payment_methods%rowtype;
  v_group uuid := gen_random_uuid();
  v_tx    uuid;
  v_note  text := nullif(btrim(coalesce(p_note, '')), '');
begin
  v_staff := app.require('owner_money_move');
  perform app.require_started(v_staff.shop_id);
  if p_client_id is null then
    raise exception 'invalid_request' using errcode = '22023';
  end if;
  if app.client_seen(p_client_id) then
    return jsonb_build_object('duplicate', true);
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;

  if p_kind = 'transfer' then
    v_from := app.money_method_any(v_staff.shop_id, p_from_method);
    v_to := app.money_method(v_staff.shop_id, p_to_method);
    if v_from.id = v_to.id then
      raise exception 'same_method' using errcode = '22023';
    end if;
    insert into public.transactions (shop_id, client_id, type, direction, amount, payment_method_id, transfer_group_id, note, staff_id)
    values (v_staff.shop_id, p_client_id, 'transfer', 'out', p_amount, v_from.id, v_group, v_note, v_staff.id)
    returning id into v_tx;
    insert into public.transactions (shop_id, type, direction, amount, payment_method_id, transfer_group_id, note, staff_id)
    values (v_staff.shop_id, 'transfer', 'in', p_amount, v_to.id, v_group, v_note, v_staff.id);
  elsif p_kind = 'withdrawal' then
    v_from := app.money_method_any(v_staff.shop_id, p_from_method);
    insert into public.transactions (shop_id, client_id, type, direction, amount, payment_method_id, note, staff_id)
    values (v_staff.shop_id, p_client_id, 'owner_withdrawal', 'out', p_amount, v_from.id, v_note, v_staff.id)
    returning id into v_tx;
  elsif p_kind = 'deposit' then
    v_to := app.money_method(v_staff.shop_id, p_to_method);
    insert into public.transactions (shop_id, client_id, type, direction, amount, payment_method_id, note, staff_id)
    values (v_staff.shop_id, p_client_id, 'owner_deposit', 'in', p_amount, v_to.id, v_note, v_staff.id)
    returning id into v_tx;
  else
    raise exception 'invalid_request' using errcode = '22023';
  end if;

  return jsonb_build_object('duplicate', false, 'transaction_id', v_tx);
end;
$$;

-- ============================================================
-- 5) التصدير إلى Excel (القسم 2.16، 11.12)
-- ============================================================
-- كل بيانات المحل للمالك، والتكلفة معها. قراءة فقط: تعمل في المحل المقفل أيضاً.
-- الملف نفسه يُنشأ في الجهاز. الأسماء مفكوكة (الموديل، الزبون، البائع، الطريقة)، والرموز تُترجَم في الواجهة.
create function public.export_data() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_shop uuid := app.current_shop_id();
begin
  if v_shop is null or not app.can(auth.uid(), 'export_data') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'shop', (select jsonb_build_object('name', s.name, 'login_code', s.login_code, 'started_at', s.started_at)
               from public.shops s where s.id = v_shop),
    'exported_at', now(),

    'phones', coalesce((
      select jsonb_agg(jsonb_build_object(
               'model', m.brand || ' ' || m.name || ' ' || m.storage,
               'imei', p.imei, 'imei2', p.imei2, 'color', p.color,
               'condition', p.condition, 'condition_note', p.condition_note,
               'source', p.source, 'status', p.status,
               'cost', p.cost, 'suggested_price', p.suggested_price,
               'extra_costs', (select coalesce(sum(c.amount), 0) from public.phone_costs c
                                where c.phone_id = p.id and c.voided_at is null),
               'received_at', p.received_at, 'added_by', st.display_name
             ) order by p.received_at, m.brand, m.name, p.imei)
        from public.phones p
        join public.models m on m.id = p.model_id
        left join public.staff st on st.id = p.added_by
       where p.shop_id = v_shop
    ), '[]'::jsonb),

    'phone_costs', coalesce((
      select jsonb_agg(jsonb_build_object(
               'created_at', c.created_at, 'model', m.brand || ' ' || m.name || ' ' || m.storage, 'imei', p.imei,
               'kind', c.kind, 'amount', c.amount, 'method_code', pm.code, 'method_name', pm.name,
               'note', c.note, 'staff', st.display_name, 'voided_at', c.voided_at, 'void_reason', c.void_reason
             ) order by c.created_at)
        from public.phone_costs c
        join public.phones p on p.id = c.phone_id
        join public.models m on m.id = p.model_id
        join public.staff st on st.id = c.staff_id
        left join public.transactions t on t.id = c.transaction_id
        left join public.payment_methods pm on pm.id = t.payment_method_id
       where c.shop_id = v_shop
    ), '[]'::jsonb),

    'accessories', coalesce((
      select jsonb_agg(jsonb_build_object(
               'name', a.name, 'category', a.category, 'suggested_price', a.suggested_price, 'is_active', a.is_active,
               'quantity', (select coalesce(sum(b.quantity_remaining), 0) from public.accessory_batches b where b.accessory_id = a.id)
             ) order by a.category, a.name)
        from public.accessories a where a.shop_id = v_shop
    ), '[]'::jsonb),

    'batches', coalesce((
      select jsonb_agg(jsonb_build_object(
               'accessory', a.name, 'category', a.category, 'received_at', b.received_at,
               'quantity_initial', b.quantity_initial, 'quantity_remaining', b.quantity_remaining,
               'unit_cost', b.unit_cost, 'source', b.source, 'note', b.note, 'added_by', st.display_name
             ) order by a.category, a.name, b.received_at)
        from public.accessory_batches b
        join public.accessories a on a.id = b.accessory_id
        left join public.staff st on st.id = b.added_by
       where b.shop_id = v_shop
    ), '[]'::jsonb),

    'sales', coalesce((
      select jsonb_agg(jsonb_build_object(
               'receipt_no', s.receipt_no, 'sold_at', s.sold_at, 'customer', c.name, 'customer_phone', c.phone,
               'staff', st.display_name, 'total', s.total, 'status', s.status, 'note', s.note,
               'voided_at', s.voided_at, 'void_reason', s.void_reason
             ) order by s.receipt_no)
        from public.sales s
        join public.staff st on st.id = s.staff_id
        left join public.customers c on c.id = s.customer_id
       where s.shop_id = v_shop
    ), '[]'::jsonb),

    'sale_items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'receipt_no', s.receipt_no, 'sold_at', s.sold_at,
               'product', coalesce(m.brand || ' ' || m.name || ' ' || m.storage, a.name),
               'imei', p.imei, 'quantity', i.quantity, 'unit_price', i.unit_price,
               'cost', i.cost, 'tax', i.tax, 'warranty_until', i.warranty_until,
               'returned_qty', i.returned_qty, 'sale_status', s.status
             ) order by s.receipt_no, (i.phone_id is null), i.id)
        from public.sale_items i
        join public.sales s on s.id = i.sale_id
        left join public.phones p on p.id = i.phone_id
        left join public.models m on m.id = p.model_id
        left join public.accessories a on a.id = i.accessory_id
       where i.shop_id = v_shop
    ), '[]'::jsonb),

    'returns', coalesce((
      select jsonb_agg(jsonb_build_object(
               'created_at', r.created_at, 'receipt_no', s.receipt_no, 'staff', st.display_name,
               'items', (select string_agg(coalesce(m.brand || ' ' || m.name || ' ' || m.storage || ' ' || p.imei,
                                                    a.name || ' ×' || ri.quantity), ' / ')
                           from public.sale_return_items ri
                           join public.sale_items si on si.id = ri.sale_item_id
                           left join public.phones p on p.id = si.phone_id
                           left join public.models m on m.id = p.model_id
                           left join public.accessories a on a.id = si.accessory_id
                          where ri.return_id = r.id),
               'return_value', r.return_value, 'debt_cancelled', r.debt_cancelled,
               'refund_amount', r.refund_amount, 'method_code', pm.code, 'method_name', pm.name,
               'trade_in_returned', r.trade_in_returned, 'note', r.note,
               'voided_at', r.voided_at, 'void_reason', r.void_reason
             ) order by r.created_at)
        from public.sale_returns r
        join public.sales s on s.id = r.sale_id
        join public.staff st on st.id = r.staff_id
        left join public.payment_methods pm on pm.id = r.refund_method_id
       where r.shop_id = v_shop
    ), '[]'::jsonb),

    'customers', coalesce((
      select jsonb_agg(jsonb_build_object(
               'name', c.name, 'phone', c.phone, 'note', c.note, 'created_at', c.created_at,
               'debt', (select coalesce(sum(d.remaining), 0) from public.debts d where d.customer_id = c.id and d.status = 'open'),
               'credit', app.customer_credit_balance(c.id)
             ) order by c.name nulls last, c.created_at)
        from public.customers c where c.shop_id = v_shop
    ), '[]'::jsonb),

    'debts', coalesce((
      select jsonb_agg(jsonb_build_object(
               'kind', d.kind, 'debtor', coalesce(c.name, c.phone, sd.display_name), 'phone', c.phone,
               'receipt_no', s.receipt_no, 'amount', d.amount, 'remaining', d.remaining,
               'due_date', d.due_date, 'status', d.status, 'created_at', d.created_at,
               'note', d.note, 'created_by', cb.display_name
             ) order by d.created_at)
        from public.debts d
        left join public.customers c on c.id = d.customer_id
        left join public.staff sd on sd.id = d.staff_debtor_id
        left join public.sales s on s.id = d.sale_id
        left join public.staff cb on cb.id = d.created_by
       where d.shop_id = v_shop
    ), '[]'::jsonb),

    'transactions', coalesce((
      select jsonb_agg(jsonb_build_object(
               'created_at', t.created_at, 'type', t.type, 'direction', t.direction, 'amount', t.amount,
               'method_code', pm.code, 'method_name', pm.name,
               'category_code', ec.code, 'category_name', ec.name,
               'customer', coalesce(c.name, c.phone), 'subject', ss.display_name,
               'receipt_no', s.receipt_no, 'reference_no', t.reference_no, 'note', t.note,
               'staff', st.display_name, 'voided_at', t.voided_at, 'void_reason', t.void_reason
             ) order by t.created_at, t.id)
        from public.transactions t
        join public.payment_methods pm on pm.id = t.payment_method_id
        join public.staff st on st.id = t.staff_id
        left join public.expense_categories ec on ec.id = t.expense_category_id
        left join public.customers c on c.id = t.customer_id
        left join public.staff ss on ss.id = t.staff_id_subject
        left join public.sales s on s.id = t.sale_id
       where t.shop_id = v_shop
    ), '[]'::jsonb),

    'balances', coalesce((
      select jsonb_agg(jsonb_build_object(
               'code', pm.code, 'name', pm.name, 'kind', pm.kind, 'is_enabled', pm.is_enabled,
               'opening_balance', pm.opening_balance, 'balance', app.method_balance(pm.id)
             ) order by pm.sort_order)
        from public.payment_methods pm
       where pm.shop_id = v_shop and pm.kind in ('cash', 'app')
    ), '[]'::jsonb),

    'reconciliations', coalesce((
      select jsonb_agg(jsonb_build_object(
               'created_at', r.created_at, 'method_code', pm.code, 'method_name', pm.name,
               'expected', r.expected, 'actual', r.actual, 'difference', r.difference,
               'note', r.note, 'staff', st.display_name
             ) order by r.created_at)
        from public.reconciliations r
        join public.payment_methods pm on pm.id = r.payment_method_id
        join public.staff st on st.id = r.staff_id
       where r.shop_id = v_shop
    ), '[]'::jsonb),

    'counts', coalesce((
      select jsonb_agg(jsonb_build_object(
               'created_at', sc.created_at, 'staff', st.display_name,
               'product', coalesce(m.brand || ' ' || m.name || ' ' || m.storage, a.name),
               'imei', p.imei, 'quantity', i.quantity, 'loss', i.cost,
               'found_at', i.found_at, 'note', sc.note
             ) order by sc.created_at, (i.phone_id is null))
        from public.stock_count_items i
        join public.stock_counts sc on sc.id = i.count_id
        join public.staff st on st.id = sc.staff_id
        left join public.phones p on p.id = i.phone_id
        left join public.models m on m.id = p.model_id
        left join public.accessory_batches b on b.id = i.batch_id
        left join public.accessories a on a.id = b.accessory_id
       where i.shop_id = v_shop
    ), '[]'::jsonb),

    'cost_edits', coalesce((
      select jsonb_agg(jsonb_build_object(
               'edited_at', e.edited_at, 'product', coalesce(m.brand || ' ' || m.name || ' ' || m.storage, a.name),
               'imei', p.imei, 'old_cost', e.old_cost, 'new_cost', e.new_cost, 'staff', st.display_name
             ) order by e.edited_at)
        from public.cost_edits e
        join public.staff st on st.id = e.edited_by
        left join public.phones p on p.id = e.phone_id
        left join public.models m on m.id = p.model_id
        left join public.accessory_batches b on b.id = e.batch_id
        left join public.accessories a on a.id = b.accessory_id
       where e.shop_id = v_shop
    ), '[]'::jsonb),

    'staff', coalesce((
      select jsonb_agg(jsonb_build_object(
               'name', s.display_name, 'role', s.role, 'can_see_cost', s.can_see_cost, 'can_buy_used', s.can_buy_used,
               'is_active', s.is_active, 'last_login_at', s.last_login_at, 'created_at', s.created_at
             ) order by (s.role = 'owner') desc, s.display_name)
        from public.staff s where s.shop_id = v_shop
    ), '[]'::jsonb)
  );
end;
$$;

-- ============================================================
-- 6) الصلاحيات
-- ============================================================

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.prepare_create_staff(text)',
    'public.prepare_reset_staff_password(uuid)',
    'public.update_staff(uuid, text, boolean, boolean)',
    'public.set_staff_active(uuid, boolean)',
    'public.set_debt_overdue_days(integer)',
    'public.export_data()'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;

commit;

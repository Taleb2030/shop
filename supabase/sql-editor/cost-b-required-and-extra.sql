-- ملف مُولَّد تلقائياً بـ scripts/bundle-migrations.mjs — لا تعدّله يدوياً.
-- الملفات: 20261127000020_cost_required.sql … 20261127000020_cost_required.sql (1)
-- طريقة الاستعمال: انسخ الملف كاملاً والصقه في Supabase ← SQL Editor ← Run.
-- كله في transaction واحدة: إن ظهر خطأ لا يُطبَّق أي شيء.

begin;

-- ============================================================
-- 20261127000020_cost_required.sql
-- ============================================================
-- التكلفة الإلزامية والتكاليف الإضافية (الجزء ب). المرجع: القسم 11.9 (يعدّل 2.2 و2.3 و2.5).
-- يُلصق بعد ملف الجزء أ (20261127000019_cost_enums.sql)، وبعد المرحلة 6.
--
-- 1) سعر الشراء إلزامي عند إدخال أي هاتف وأي دفعة إكسسوارات.
-- 2) إدخال البضاعة للمالك وللبائع الذي عنده «رؤية التكلفة» فقط.
-- 3) تكاليف إضافية اختيارية (ضريبة، إصلاح، أخرى) لأي هاتف في المخزون، عند الإدخال أو بعده:
--    تُضاف إلى تكلفته، ومالها يخرج من الطريقة المختارة (بعد البدء). ليست مصروفاً.

-- ============================================================
-- 1) الصلاحيات: receive_stock يتطلب can_see_cost
-- ============================================================
-- (نفس الدالتين من المرحلة 1 مع هذا التغيير فقط. النسخة المطابقة في packages/core/src/permissions.ts.)

create or replace function app.all_actions() returns text[]
language sql immutable set search_path = '' as $$
  select array[
    -- المالك والبائع
    'sell',                  -- البيع بكل طرق الدفع ومنها الدين
    'record_expense',        -- تسجيل مصروف
    'record_service',        -- تسجيل خدمة
    'record_debt_payment',   -- تسجيل سداد دين
    'process_return',        -- الإرجاع
    'view_suggested_price',  -- رؤية سعر البيع المقترح
    'create_customer',       -- حفظ زبون جديد
    'stock_count',           -- الجرد
    -- حسب صلاحيات البائع
    'view_cost',             -- رؤية سعر التكلفة وإدخاله (can_see_cost)
    'buy_used',              -- شراء مستعمل / قبول مبادلة (can_buy_used)
    'receive_stock',         -- إدخال هواتف وإكسسوارات للمخزون (can_see_cost، لأن التكلفة إلزامية؛ القسم 11.9)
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

create or replace function app.can(p_staff_id uuid, p_action text, p_ctx jsonb default '{}'::jsonb)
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
         'view_suggested_price', 'create_customer', 'stock_count' then
      return true;

    when 'view_cost' then
      return v_staff.can_see_cost;

    -- التكلفة إلزامية عند الإدخال، فالإدخال لمن يرى التكلفة فقط (القسم 11.9)
    when 'receive_stock' then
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

-- إضافة موديل خاص ينقص: لمن يُدخل البضاعة، أو لمن يشتري المستعمل ويقبل المبادلة.
drop policy models_insert_shop on public.models;
create policy models_insert_shop on public.models
  for insert to authenticated
  with check (
    shop_id = (select app.current_shop_id())
    and app.shop_is_writable(shop_id)
    and (app.can((select auth.uid()), 'receive_stock') or app.can((select auth.uid()), 'buy_used'))
  );

-- ============================================================
-- 2) التكلفة إلزامية في دوال الإدخال والتعديل (نفس دوال المرحلة 4 مع فحص cost_required)
-- ============================================================

create or replace function public.receive_phones(
  p_model_id        uuid,
  p_condition       public.phone_condition,
  p_condition_note  text,
  p_cost            integer,
  p_suggested_price integer,
  p_source          text,
  p_received_at     timestamptz,
  p_phones          jsonb
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_staff  public.staff%rowtype;
  v_source text;
  v_at     timestamptz;
  v_item   jsonb;
  v_imei   text;
  v_imei2  text;
  v_seen   text[] := '{}';
  v_phone_id uuid;
  v_count  integer := 0;
begin
  v_staff := app.require('receive_stock');

  -- سعر الشراء إلزامي (القسم 11.9)
  if p_cost is null then
    raise exception 'cost_required' using errcode = '22023';
  end if;
  if p_cost is not null and not app.can(v_staff.id, 'view_cost') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_suggested_price is not null and not app.can(v_staff.id, 'set_suggested_price') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_cost is not null and p_cost < 0 or p_suggested_price is not null and p_suggested_price < 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_condition is null then
    raise exception 'invalid_condition' using errcode = '22023';
  end if;
  if p_phones is null or jsonb_typeof(p_phones) <> 'array' or jsonb_array_length(p_phones) = 0 then
    raise exception 'no_phones' using errcode = '22023';
  end if;
  if jsonb_array_length(p_phones) > 200 then
    raise exception 'too_many_phones' using errcode = '22023';
  end if;

  v_source := app.stock_source(v_staff.shop_id, p_source);
  v_at := app.entry_date(p_received_at);

  for v_item in select * from jsonb_array_elements(p_phones) loop
    v_imei := btrim(coalesce(v_item ->> 'imei', ''));
    v_imei2 := nullif(btrim(coalesce(v_item ->> 'imei2', '')), '');

    if not app.imei_is_valid(v_imei) then
      raise exception 'invalid_imei: %', v_imei using errcode = '22023';
    end if;
    if v_imei2 is not null and not app.imei_is_valid(v_imei2) then
      raise exception 'invalid_imei: %', v_imei2 using errcode = '22023';
    end if;
    -- نفس الرقم مرتين في نفس المجموعة
    if v_imei = any (v_seen) or v_imei = v_imei2 then
      raise exception 'duplicate_imei: %', v_imei using errcode = '22023';
    end if;
    if v_imei2 is not null and v_imei2 = any (v_seen) then
      raise exception 'duplicate_imei: %', v_imei2 using errcode = '22023';
    end if;
    v_seen := v_seen || v_imei;
    if v_imei2 is not null then
      v_seen := v_seen || v_imei2;
    end if;

    if exists (
      select 1 from public.phones p
       where p.shop_id = v_staff.shop_id and p.status = 'in_stock'
         and (p.imei in (v_imei, v_imei2) or p.imei2 in (v_imei, v_imei2))
    ) then
      raise exception 'imei_in_stock: %', v_imei using errcode = '23505';
    end if;

    insert into public.phones (
      shop_id, model_id, imei, imei2, color, condition, condition_note, source,
      cost, suggested_price, status, received_at, added_by
    ) values (
      v_staff.shop_id, p_model_id, v_imei, v_imei2,
      nullif(btrim(coalesce(v_item ->> 'color', '')), ''),
      p_condition, nullif(btrim(coalesce(p_condition_note, '')), ''),
      v_source::public.phone_source,
      p_cost, p_suggested_price, 'in_stock', v_at, v_staff.id
    ) returning id into v_phone_id;

    insert into public.stock_movements (shop_id, kind, phone_id, quantity, staff_id, created_at)
    values (v_staff.shop_id, case when v_source = 'opening' then 'opening' else 'receive' end::public.stock_movement_kind,
            v_phone_id, 1, v_staff.id, v_at);

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

create or replace function public.receive_accessory_batch(
  p_accessory_id    uuid,
  p_name            text,
  p_category        text,
  p_suggested_price integer,
  p_quantity        integer,
  p_unit_cost       integer,
  p_source          text,
  p_received_at     timestamptz,
  p_note            text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_staff  public.staff%rowtype;
  v_source text;
  v_at     timestamptz;
  v_acc_id uuid := p_accessory_id;
  v_batch_id uuid;
begin
  v_staff := app.require('receive_stock');

  -- تكلفة القطعة إلزامية (القسم 11.9)
  if p_unit_cost is null then
    raise exception 'cost_required' using errcode = '22023';
  end if;
  if p_unit_cost is not null and not app.can(v_staff.id, 'view_cost') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_suggested_price is not null and not app.can(v_staff.id, 'set_suggested_price') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'invalid_quantity' using errcode = '22023';
  end if;
  if p_unit_cost is not null and p_unit_cost < 0 or p_suggested_price is not null and p_suggested_price < 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;

  v_source := app.stock_source(v_staff.shop_id, p_source);
  v_at := app.entry_date(p_received_at);

  if v_acc_id is null then
    if nullif(btrim(coalesce(p_name, '')), '') is null then
      raise exception 'invalid_accessory_name' using errcode = '22023';
    end if;
    if nullif(btrim(coalesce(p_category, '')), '') is null then
      raise exception 'invalid_accessory_category' using errcode = '22023';
    end if;
    insert into public.accessories (shop_id, name, category, suggested_price)
    values (v_staff.shop_id, btrim(p_name), btrim(p_category), p_suggested_price)
    returning id into v_acc_id;
  else
    if not exists (select 1 from public.accessories a where a.id = v_acc_id and a.shop_id = v_staff.shop_id) then
      raise exception 'not_found' using errcode = 'P0002';
    end if;
    if p_suggested_price is not null then
      update public.accessories set suggested_price = p_suggested_price where id = v_acc_id;
    end if;
  end if;

  insert into public.accessory_batches (
    shop_id, accessory_id, quantity_initial, quantity_remaining, unit_cost, received_at, note, added_by, source
  ) values (
    v_staff.shop_id, v_acc_id, p_quantity, p_quantity, p_unit_cost, v_at,
    nullif(btrim(coalesce(p_note, '')), ''), v_staff.id, v_source
  ) returning id into v_batch_id;

  insert into public.stock_movements (shop_id, kind, batch_id, quantity, staff_id, created_at)
  values (v_staff.shop_id, case when v_source = 'opening' then 'opening' else 'receive' end::public.stock_movement_kind,
          v_batch_id, p_quantity, v_staff.id, v_at);

  return v_batch_id;
end;
$$;

create or replace function public.update_phone(
  p_phone_id        uuid,
  p_model_id        uuid,
  p_imei            text,
  p_imei2           text,
  p_color           text,
  p_condition       public.phone_condition,
  p_condition_note  text,
  p_cost            integer,
  p_suggested_price integer,
  p_received_at     timestamptz
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
  v_imei  text := btrim(coalesce(p_imei, ''));
  v_imei2 text := nullif(btrim(coalesce(p_imei2, '')), '');
begin
  v_staff := app.require('edit_setup_product');
  perform app.require_setup_mode(v_staff.shop_id);

  if p_cost is null then
    raise exception 'cost_required' using errcode = '22023';
  end if;
  if not app.imei_is_valid(v_imei) then
    raise exception 'invalid_imei: %', v_imei using errcode = '22023';
  end if;
  if v_imei2 is not null and (not app.imei_is_valid(v_imei2) or v_imei2 = v_imei) then
    raise exception 'invalid_imei: %', v_imei2 using errcode = '22023';
  end if;
  if p_cost is not null and p_cost < 0 or p_suggested_price is not null and p_suggested_price < 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.phones p
     where p.shop_id = v_staff.shop_id and p.status = 'in_stock' and p.id <> p_phone_id
       and (p.imei in (v_imei, v_imei2) or p.imei2 in (v_imei, v_imei2))
  ) then
    raise exception 'imei_in_stock: %', v_imei using errcode = '23505';
  end if;

  update public.phones set
    model_id = p_model_id,
    imei = v_imei,
    imei2 = v_imei2,
    color = nullif(btrim(coalesce(p_color, '')), ''),
    condition = p_condition,
    condition_note = nullif(btrim(coalesce(p_condition_note, '')), ''),
    cost = p_cost,
    suggested_price = p_suggested_price,
    received_at = app.entry_date(p_received_at)
  where id = p_phone_id and shop_id = v_staff.shop_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  update public.stock_movements set created_at = app.entry_date(p_received_at)
   where phone_id = p_phone_id and kind = 'opening';
end;
$$;

create or replace function public.update_accessory_batch(
  p_batch_id    uuid,
  p_quantity    integer,
  p_unit_cost   integer,
  p_received_at timestamptz,
  p_note        text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
  v_at timestamptz;
begin
  v_staff := app.require('edit_setup_product');
  perform app.require_setup_mode(v_staff.shop_id);
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'invalid_quantity' using errcode = '22023';
  end if;
  if p_unit_cost is null then
    raise exception 'cost_required' using errcode = '22023';
  end if;
  if p_unit_cost is not null and p_unit_cost < 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  v_at := app.entry_date(p_received_at);

  update public.accessory_batches set
    quantity_initial = p_quantity,
    quantity_remaining = p_quantity,
    unit_cost = p_unit_cost,
    received_at = v_at,
    note = nullif(btrim(coalesce(p_note, '')), '')
  where id = p_batch_id and shop_id = v_staff.shop_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  update public.stock_movements set quantity = p_quantity, created_at = v_at
   where batch_id = p_batch_id and kind = 'opening';
end;
$$;

-- ============================================================
-- 3) التكاليف الإضافية على الهاتف
-- ============================================================

create table public.phone_costs (
  id             uuid primary key default gen_random_uuid(),
  shop_id        uuid not null references public.shops (id) on delete cascade,
  client_id      uuid,                       -- معرّف العملية من الجهاز (لمنع التكرار)
  phone_id       uuid not null,
  kind           text not null check (kind in ('tax', 'repair', 'other')),
  amount         integer not null check (amount > 0),
  transaction_id uuid,                       -- حركة المال الخارجة (بعد البدء فقط)
  note           text,
  staff_id       uuid not null,
  created_at     timestamptz not null default now(),
  voided_at      timestamptz,
  voided_by      uuid,
  void_reason    text,

  constraint phone_costs_phone_fk foreign key (phone_id, shop_id) references public.phones (id, shop_id),
  constraint phone_costs_tx_fk foreign key (transaction_id, shop_id) references public.transactions (id, shop_id),
  constraint phone_costs_staff_fk foreign key (staff_id, shop_id) references public.staff (id, shop_id),
  constraint phone_costs_voided_by_fk foreign key (voided_by, shop_id) references public.staff (id, shop_id),
  constraint phone_costs_void_consistent check (
    (voided_at is null) = (voided_by is null) and (voided_at is null) = (void_reason is null)
  )
);
create index phone_costs_phone_idx on public.phone_costs (phone_id);
create index phone_costs_client_idx on public.phone_costs (client_id) where client_id is not null;

-- بيانات تكلفة: لمن يرى التكلفة فقط (القسم 5).
alter table public.phone_costs enable row level security;
revoke all on public.phone_costs from anon, authenticated;
grant select on public.phone_costs to authenticated;
create policy phone_costs_select on public.phone_costs
  for select to authenticated
  using (shop_id = (select app.current_shop_id()) and app.can((select auth.uid()), 'view_cost'));

-- تكلفة إضافية على هاتف أو أكثر (نفس المبلغ لكل هاتف). حركة مال لكل هاتف، فيُلغى كل واحد وحده.
-- في وضع الإعداد: تُضاف إلى التكلفة بلا حركة مال، لأن أرصدة البداية تُكتب عند «ابدأ العمل».
create function public.add_phone_costs(
  p_client_id uuid,
  p_phone_ids uuid[],
  p_kind      text,
  p_amount    integer,
  p_method_id uuid,
  p_note      text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_staff   public.staff%rowtype;
  v_started boolean;
  v_phone   public.phones%rowtype;
  v_pid     uuid;
  v_tx      uuid;
  v_count   integer := 0;
begin
  v_staff := app.require('receive_stock');
  if not app.can(v_staff.id, 'view_cost') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_client_id is null then
    raise exception 'invalid_request' using errcode = '22023';
  end if;
  if exists (select 1 from public.phone_costs c where c.client_id = p_client_id) then
    return jsonb_build_object('duplicate', true);
  end if;
  if p_kind is null or p_kind not in ('tax', 'repair', 'other') then
    raise exception 'invalid_cost_kind' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_phone_ids is null or cardinality(p_phone_ids) = 0 or cardinality(p_phone_ids) > 200 then
    raise exception 'invalid_request' using errcode = '22023';
  end if;

  v_started := app.shop_is_started(v_staff.shop_id);
  if v_started and not exists (
    select 1 from public.payment_methods pm
     where pm.id = p_method_id and pm.shop_id = v_staff.shop_id and pm.is_enabled and pm.kind in ('cash', 'app')
  ) then
    raise exception 'invalid_payment_method' using errcode = '22023';
  end if;

  foreach v_pid in array p_phone_ids loop
    select * into v_phone from public.phones p where p.id = v_pid and p.shop_id = v_staff.shop_id for update;
    if not found or v_phone.status <> 'in_stock' then
      raise exception 'phone_not_in_stock: %', coalesce(v_phone.imei, '') using errcode = 'P0001';
    end if;

    v_tx := null;
    if v_started then
      insert into public.transactions (shop_id, type, direction, amount, payment_method_id, phone_id, note, staff_id)
      values (v_staff.shop_id, 'phone_cost', 'out', p_amount, p_method_id, v_phone.id,
              nullif(btrim(coalesce(p_note, '')), ''), v_staff.id)
      returning id into v_tx;
    end if;

    insert into public.phone_costs (shop_id, client_id, phone_id, kind, amount, transaction_id, note, staff_id)
    values (v_staff.shop_id, p_client_id, v_phone.id, p_kind, p_amount, v_tx,
            nullif(btrim(coalesce(p_note, '')), ''), v_staff.id);

    -- تُضاف إلى تكلفة الهاتف (الهاتف القديم بلا تكلفة يبقى «بلا تكلفة» حتى تُكمَل)
    update public.phones set cost = cost + p_amount where id = v_phone.id and cost is not null;
    v_count := v_count + 1;
  end loop;

  return jsonb_build_object('duplicate', false, 'count', v_count, 'total', v_count * p_amount);
end;
$$;

-- إلغاء تكلفة إضافية (خطأ إدخال): تُطرح من تكلفة الهاتف، وتُلغى حركة مالها. الهاتف يجب أن يكون في المخزون.
create function public.void_phone_cost(p_phone_cost_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_cost  public.phone_costs%rowtype;
  v_staff public.staff%rowtype;
  v_phone public.phones%rowtype;
begin
  select * into v_cost from public.phone_costs c
   where c.id = p_phone_cost_id and c.shop_id = app.current_shop_id() for update;
  if not found or v_cost.voided_at is not null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  v_staff := app.require_void(v_cost.staff_id, v_cost.created_at, p_reason);

  select * into v_phone from public.phones p where p.id = v_cost.phone_id for update;
  if v_phone.status <> 'in_stock' then
    raise exception 'phone_not_in_stock: %', v_phone.imei using errcode = 'P0001';
  end if;

  update public.phones set cost = cost - v_cost.amount where id = v_phone.id and cost is not null;
  update public.phone_costs set voided_at = now(), voided_by = v_staff.id, void_reason = btrim(p_reason) where id = v_cost.id;
  if v_cost.transaction_id is not null then
    update public.transactions set voided_at = now(), voided_by = v_staff.id, void_reason = btrim(p_reason)
     where id = v_cost.transaction_id;
  end if;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.add_phone_costs(uuid, uuid[], text, integer, uuid, text)',
    'public.void_phone_cost(uuid, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;

commit;

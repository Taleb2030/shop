-- ملف مُولَّد تلقائياً بـ scripts/bundle-migrations.mjs — لا تعدّله يدوياً.
-- الملفات: 20261127000014_setup_mode.sql … 20261127000014_setup_mode.sql (1)
-- طريقة الاستعمال: انسخ الملف كاملاً والصقه في Supabase ← SQL Editor ← Run.
-- كله في transaction واحدة: إن ظهر خطأ لا يُطبَّق أي شيء.

begin;

-- ============================================================
-- 20261127000014_setup_mode.sql
-- ============================================================
-- المرحلة 4 — وضع الإعداد: إدخال الهواتف والإكسسوارات، والديون الافتتاحية، و«ابدأ العمل».
-- المرجع: القسم 2.3، 2.4، 2.5، 2.6، 2.7، 4، و11.5.
--
-- كل دالة: app.require() (المستخدم، الجهاز، كلمة المرور، قفل المحل، can())، ثم وضع الإعداد أو البدء.

-- ============================================================
-- 1) إضافات على الجداول
-- ============================================================

-- بضاعة تأتي المالك دعماً خارجياً بعد البدء (القسم 11.5).
-- (لا تُستعمل القيمة الجديدة في هذا الملف نفسه، لأن PostgreSQL لا يسمح بذلك في نفس الـ transaction.)
alter type public.phone_source add value if not exists 'capital';

-- مصدر دفعة الإكسسوار، مثل الهواتف: افتتاحية / مورد / دعم (القسم 11.5).
alter table public.accessory_batches
  add column source text not null default 'supplier'
  check (source in ('opening', 'supplier', 'capital'));
grant select (source) on public.accessory_batches to authenticated;

create or replace view public.accessory_batches_v with (security_barrier = true) as
select
  b.id, b.shop_id, b.accessory_id, b.quantity_initial, b.quantity_remaining,
  case when perm.see_cost then b.unit_cost end as unit_cost,
  b.received_at, b.note, b.added_by, b.source
from public.accessory_batches b
cross join lateral (select app.can(auth.uid(), 'view_cost') as see_cost) perm
where b.shop_id = app.current_shop_id();

-- الدين الافتتاحي بلا تاريخ أصلي يأخذ تاريخ البدء (القسم 2.3)، وهو غير معروف وقت الإدخال.
-- true = ينتظر «ابدأ العمل» ليأخذ تاريخه.
alter table public.debts
  add column opening_date_pending boolean not null default false,
  add constraint debts_opening_date_pending check (not opening_date_pending or kind = 'opening');

-- ============================================================
-- 2) أدوات تحقق
-- ============================================================

-- IMEI: 15 رقماً وخانة تحقق صحيحة (Luhn). يرفض المسح الخاطئ وأخطاء الكتابة (القسم 11.5).
-- نفس القاعدة في packages/core/src/imei.ts.
create function app.imei_is_valid(p_imei text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  v_sum integer := 0;
  v_digit integer;
  i integer;
begin
  if p_imei is null or p_imei !~ '^[0-9]{15}$' then
    return false;
  end if;
  for i in 1..15 loop
    v_digit := substr(p_imei, i, 1)::integer;
    if i % 2 = 0 then
      v_digit := v_digit * 2;
      if v_digit > 9 then v_digit := v_digit - 9; end if;
    end if;
    v_sum := v_sum + v_digit;
  end loop;
  return v_sum % 10 = 0;
end;
$$;

-- تاريخ الإدخال اختياري (الافتراضي الآن)، ولا يكون في المستقبل (القسم 11.5).
create function app.entry_date(p_value timestamptz) returns timestamptz
language plpgsql stable set search_path = '' as $$
begin
  if p_value is null then
    return now();
  end if;
  if p_value > now() + interval '1 minute' then
    raise exception 'invalid_date' using errcode = '22023';
  end if;
  return p_value;
end;
$$;

-- مصدر البضاعة: «افتتاحية» في وضع الإعداد، و«مورد» أو «دعم» بعد البدء.
create function app.stock_source(p_shop_id uuid, p_requested text) returns text
language plpgsql stable set search_path = '' as $$
begin
  if not app.shop_is_started(p_shop_id) then
    if p_requested is not null and p_requested <> 'opening' then
      raise exception 'invalid_source' using errcode = '22023';
    end if;
    return 'opening';
  end if;
  if coalesce(p_requested, 'supplier') not in ('supplier', 'capital') then
    raise exception 'invalid_source' using errcode = '22023';
  end if;
  return coalesce(p_requested, 'supplier');
end;
$$;

revoke all on function app.imei_is_valid(text), app.entry_date(timestamptz), app.stock_source(uuid, text) from public;
grant execute on function app.imei_is_valid(text), app.entry_date(timestamptz), app.stock_source(uuid, text)
  to authenticated, service_role;

-- ============================================================
-- 3) الهواتف
-- ============================================================

-- إدخال مجموعة هواتف: موديل وحالة وتكلفة وسعر مرة واحدة، ثم قائمة IMEI (القسم 2.5).
-- p_phones: [{ "imei": "…", "imei2": "…" | null, "color": "…" | null }, …]
create function public.receive_phones(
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

-- تعديل سعر هاتف معيّن بعد إدخال المجموعة (القسم 2.5). للمالك فقط، في أي وقت.
create function public.set_phone_price(p_phone_id uuid, p_suggested_price integer) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
begin
  v_staff := app.require('set_suggested_price');
  if p_suggested_price is not null and p_suggested_price < 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  update public.phones
     set suggested_price = p_suggested_price
   where id = p_phone_id and shop_id = v_staff.shop_id and status = 'in_stock';
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
end;
$$;

-- تعديل هاتف في وضع الإعداد فقط، للمالك فقط (القسم 2.3 و11.2). بعد البدء: الجرد وتعديل التكلفة.
create function public.update_phone(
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

-- حذف هاتف: في وضع الإعداد فقط (لا مبيعات بعد)، للمالك فقط. بعد البدء لا يُحذف أي منتج (القسم 2.3).
create function public.delete_phone(p_phone_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
begin
  v_staff := app.require('edit_setup_product');
  perform app.require_setup_mode(v_staff.shop_id);
  delete from public.stock_movements where phone_id = p_phone_id and shop_id = v_staff.shop_id;
  delete from public.phones where id = p_phone_id and shop_id = v_staff.shop_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
end;
$$;

-- ============================================================
-- 4) الإكسسوارات: كل عملية شراء = دفعة منفصلة (القسم 2.6)
-- ============================================================

-- p_accessory_id: إكسسوار موجود؛ أو null مع p_name وp_category لإكسسوار جديد.
create function public.receive_accessory_batch(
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

-- السعر المقترح للإكسسوار: للمالك فقط، في أي وقت.
create function public.set_accessory_price(p_accessory_id uuid, p_suggested_price integer) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
begin
  v_staff := app.require('set_suggested_price');
  if p_suggested_price is not null and p_suggested_price < 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  update public.accessories set suggested_price = p_suggested_price
   where id = p_accessory_id and shop_id = v_staff.shop_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
end;
$$;

-- تعديل اسم الإكسسوار وصنفه: في وضع الإعداد، للمالك.
create function public.update_accessory(p_accessory_id uuid, p_name text, p_category text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
begin
  v_staff := app.require('edit_setup_product');
  perform app.require_setup_mode(v_staff.shop_id);
  if nullif(btrim(coalesce(p_name, '')), '') is null then
    raise exception 'invalid_accessory_name' using errcode = '22023';
  end if;
  if nullif(btrim(coalesce(p_category, '')), '') is null then
    raise exception 'invalid_accessory_category' using errcode = '22023';
  end if;
  update public.accessories set name = btrim(p_name), category = btrim(p_category)
   where id = p_accessory_id and shop_id = v_staff.shop_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
end;
$$;

-- تعديل دفعة: في وضع الإعداد فقط، للمالك (لا مبيعات بعد، فالمتبقي = العدد).
create function public.update_accessory_batch(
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

-- حذف دفعة: في وضع الإعداد فقط، للمالك. إن لم يبقَ للإكسسوار دفعات يُحذف هو أيضاً.
create function public.delete_accessory_batch(p_batch_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
  v_acc_id uuid;
begin
  v_staff := app.require('edit_setup_product');
  perform app.require_setup_mode(v_staff.shop_id);

  select accessory_id into v_acc_id from public.accessory_batches
   where id = p_batch_id and shop_id = v_staff.shop_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  delete from public.stock_movements where batch_id = p_batch_id;
  delete from public.accessory_batches where id = p_batch_id;
  if not exists (select 1 from public.accessory_batches b where b.accessory_id = v_acc_id) then
    delete from public.accessories where id = v_acc_id;
  end if;
end;
$$;

-- ============================================================
-- 5) الديون الافتتاحية (القسم 2.3)
-- ============================================================

-- اسم الزبون إجباري. في وضع الإعداد: التاريخ الأصلي اختياري، وإلا فتاريخ البدء.
-- بعد البدء (المالك فقط): يُسجَّل بتاريخ إضافته. لا ربح، ولا مخزون، ولا أرصدة.
-- p_customer_id: زبون موجود؛ أو null مع p_customer_name (وهاتف اختياري) لزبون جديد.
create function public.add_opening_debt(
  p_customer_id    uuid,
  p_customer_name  text,
  p_customer_phone text,
  p_amount         integer,
  p_original_date  date,
  p_note           text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_staff   public.staff%rowtype;
  v_started boolean;
  v_cust_id uuid := p_customer_id;
  v_name    text;
  v_debt_id uuid;
begin
  v_staff := app.require('add_opening_debt');
  v_started := app.shop_is_started(v_staff.shop_id);

  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if v_started and p_original_date is not null then
    raise exception 'original_date_setup_only' using errcode = '22023';
  end if;
  if p_original_date is not null and p_original_date > current_date then
    raise exception 'invalid_date' using errcode = '22023';
  end if;

  if v_cust_id is null then
    v_name := nullif(btrim(coalesce(p_customer_name, '')), '');
    if v_name is null then
      raise exception 'customer_name_required' using errcode = '22023';
    end if;
    if not app.can(v_staff.id, 'create_customer') then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    insert into public.customers (shop_id, name, phone)
    values (v_staff.shop_id, v_name, nullif(btrim(coalesce(p_customer_phone, '')), ''))
    returning id into v_cust_id;
  else
    select nullif(btrim(coalesce(c.name, '')), '') into v_name
      from public.customers c where c.id = v_cust_id and c.shop_id = v_staff.shop_id;
    if not found then
      raise exception 'not_found' using errcode = 'P0002';
    end if;
    if v_name is null then
      raise exception 'customer_name_required' using errcode = '22023';
    end if;
  end if;

  insert into public.debts (
    shop_id, kind, customer_id, amount, remaining, status, note, created_at, created_by, opening_date_pending
  ) values (
    v_staff.shop_id, 'opening', v_cust_id, p_amount, p_amount, 'open',
    nullif(btrim(coalesce(p_note, '')), ''),
    coalesce(p_original_date::timestamptz, now()),
    v_staff.id,
    not v_started and p_original_date is null
  ) returning id into v_debt_id;

  return v_debt_id;
end;
$$;

-- تعديل دين افتتاحي: في وضع الإعداد فقط، للمالك (القسم 11.5).
create function public.update_opening_debt(
  p_debt_id       uuid,
  p_amount        integer,
  p_original_date date,
  p_note          text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
begin
  v_staff := app.require('edit_setup_product');
  perform app.require_setup_mode(v_staff.shop_id);
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_original_date is not null and p_original_date > current_date then
    raise exception 'invalid_date' using errcode = '22023';
  end if;
  update public.debts set
    amount = p_amount,
    remaining = p_amount,
    note = nullif(btrim(coalesce(p_note, '')), ''),
    created_at = coalesce(p_original_date::timestamptz, now()),
    opening_date_pending = p_original_date is null
  where id = p_debt_id and shop_id = v_staff.shop_id and kind = 'opening';
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
end;
$$;

create function public.delete_opening_debt(p_debt_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
begin
  v_staff := app.require('edit_setup_product');
  perform app.require_setup_mode(v_staff.shop_id);
  delete from public.debts where id = p_debt_id and shop_id = v_staff.shop_id and kind = 'opening';
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
end;
$$;

-- ============================================================
-- 6) «ابدأ العمل» (القسم 2.3)
-- ============================================================

-- p_balances: { "<payment_method_id>": <رصيد البداية>, … } لكل طريقة دفع مالية مفعّلة.
-- بعدها: الأرصدة مقفلة، ولا حذف للمنتجات، والديون الافتتاحية بلا تاريخ تأخذ تاريخ البدء.
create function public.start_shop(p_balances jsonb) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
  v_method record;
  v_key text;
  v_value jsonb;
  v_started timestamptz := now();
begin
  v_staff := app.require('start_shop');
  perform app.require_setup_mode(v_staff.shop_id);

  if p_balances is null or jsonb_typeof(p_balances) <> 'object' then
    raise exception 'invalid_balances' using errcode = '22023';
  end if;

  -- كل مفتاح طريقة دفع مالية من هذا المحل، والقيمة عدد صحيح ≥ 0
  for v_key, v_value in select * from jsonb_each(p_balances) loop
    if v_key !~ '^[0-9a-f-]{36}$' or not exists (
      select 1 from public.payment_methods pm
       where pm.id = v_key::uuid and pm.shop_id = v_staff.shop_id and pm.kind in ('cash', 'app')
    ) then
      raise exception 'invalid_balances' using errcode = '22023';
    end if;
    if jsonb_typeof(v_value) <> 'number' or (v_value #>> '{}') !~ '^[0-9]+$' then
      raise exception 'invalid_amount' using errcode = '22023';
    end if;
  end loop;

  -- كل طريقة مالية مفعّلة يجب أن يُعطى رصيدها (0 مقبول)
  for v_method in
    select pm.id from public.payment_methods pm
     where pm.shop_id = v_staff.shop_id and pm.kind in ('cash', 'app') and pm.is_enabled
  loop
    if not (p_balances ? v_method.id::text) then
      raise exception 'missing_balance' using errcode = '22023';
    end if;
  end loop;

  update public.payment_methods pm
     set opening_balance = (p_balances ->> pm.id::text)::integer
   where pm.shop_id = v_staff.shop_id and p_balances ? pm.id::text;

  update public.debts
     set created_at = v_started, opening_date_pending = false
   where shop_id = v_staff.shop_id and opening_date_pending;

  update public.shops set started_at = v_started where id = v_staff.shop_id;
  return v_started;
end;
$$;

-- أرصدة البداية للعرض في شاشة «ابدأ العمل» (للمالك؛ القراءة المباشرة للعمود ممنوعة).
create function public.opening_balances() returns table (payment_method_id uuid, opening_balance integer)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_shop uuid := app.current_shop_id();
begin
  if v_shop is null or not app.can(auth.uid(), 'start_shop') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select pm.id, pm.opening_balance from public.payment_methods pm
     where pm.shop_id = v_shop and pm.kind in ('cash', 'app');
end;
$$;

-- ============================================================
-- 7) الصلاحيات
-- ============================================================

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.receive_phones(uuid, public.phone_condition, text, integer, integer, text, timestamptz, jsonb)',
    'public.set_phone_price(uuid, integer)',
    'public.update_phone(uuid, uuid, text, text, text, public.phone_condition, text, integer, integer, timestamptz)',
    'public.delete_phone(uuid)',
    'public.receive_accessory_batch(uuid, text, text, integer, integer, integer, text, timestamptz, text)',
    'public.set_accessory_price(uuid, integer)',
    'public.update_accessory(uuid, text, text)',
    'public.update_accessory_batch(uuid, integer, integer, timestamptz, text)',
    'public.delete_accessory_batch(uuid)',
    'public.add_opening_debt(uuid, text, text, integer, date, text)',
    'public.update_opening_debt(uuid, integer, date, text)',
    'public.delete_opening_debt(uuid)',
    'public.start_shop(jsonb)',
    'public.opening_balances()'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;

commit;

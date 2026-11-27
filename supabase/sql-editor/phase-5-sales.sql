-- ملف مُولَّد تلقائياً بـ scripts/bundle-migrations.mjs — لا تعدّله يدوياً.
-- الملفات: 20261127000015_sales.sql … 20261127000015_sales.sql (1)
-- طريقة الاستعمال: انسخ الملف كاملاً والصقه في Supabase ← SQL Editor ← Run.
-- كله في transaction واحدة: إن ظهر خطأ لا يُطبَّق أي شيء.

begin;

-- ============================================================
-- 20261127000015_sales.sql
-- ============================================================
-- المرحلة 5 — البيع: تقسيم الدفع، والدين، والمبادلة، والضريبة، والضمان، والوصل؛ وشراء المستعمل.
-- المرجع: القسم 2.8، 2.9، 2.10، 2.14، 3.3، 4، و11.6.

-- ============================================================
-- 1) البيع
-- ============================================================

-- create_sale: بيعة واحدة في transaction واحدة (القسم 4).
--
-- p_client_id: معرّف من الجهاز. إن وصلت نفس البيعة مرتين تُسجَّل مرة واحدة (السيناريو 11).
-- p_items: [
--   { "type": "phone", "phone_id": uuid, "unit_price": int,
--     "tax": int|null, "tax_method_id": uuid|null, "warranty_until": "YYYY-MM-DD"|null },
--   { "type": "accessory", "accessory_id": uuid, "quantity": int, "unit_price": int,
--     "warranty_until": "YYYY-MM-DD"|null }
-- ]                          unit_price = سعر القطعة الفعلي بعد المساومة
-- p_payments: [{ "method_id": uuid, "amount": int, "reference_no": text|null }]
--                            مجموعها = مجموع البيعة. يشمل «دين» و«هاتف مقابل».
-- p_customer: null | { "id": uuid } | { "name": text|null, "phone": text|null }
-- p_debt:     null | { "due_date": "YYYY-MM-DD"|null, "note": text|null }   (مع سطر «دين»)
-- p_trade_in: null | { "model_id", "imei", "imei2", "color", "condition_note" }
--                    (مع سطر «هاتف مقابل»؛ قيمته = مبلغ ذلك السطر)
create function public.create_sale(
  p_client_id uuid,
  p_items     jsonb,
  p_payments  jsonb,
  p_customer  jsonb,
  p_debt      jsonb,
  p_trade_in  jsonb,
  p_note      text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_staff      public.staff%rowtype;
  v_existing   public.sales%rowtype;
  v_item       jsonb;
  v_pay        jsonb;
  v_phone      public.phones%rowtype;
  v_method     public.payment_methods%rowtype;
  v_batch      record;
  v_total      bigint := 0;
  v_paid       bigint := 0;
  v_debt_amt   integer := 0;
  v_trade_amt  integer := 0;
  v_seen_methods uuid[] := '{}';
  v_seen_phones  uuid[] := '{}';
  v_customer_id uuid;
  v_cust_name  text;
  v_receipt_no integer;
  v_sale_id    uuid;
  v_item_id    uuid;
  v_qty        integer;
  v_take       integer;
  v_left       integer;
  v_line_cost  bigint;
  v_cost_known boolean;
  v_price      integer;
  v_tax        integer;
  v_warranty   date;
  v_old_phone_id uuid;
  v_old_imei   text;
  v_old_imei2  text;
  v_acc_name   text;
begin
  v_staff := app.require('sell');
  perform app.require_started(v_staff.shop_id);

  -- نفس البيعة مرسلة مرتين ← تُعاد الأولى كما هي
  if p_client_id is null then
    raise exception 'invalid_request' using errcode = '22023';
  end if;
  select * into v_existing from public.sales s where s.client_id = p_client_id;
  if found then
    if v_existing.shop_id <> v_staff.shop_id then
      raise exception 'invalid_request' using errcode = '22023';
    end if;
    return jsonb_build_object('sale_id', v_existing.id, 'receipt_no', v_existing.receipt_no, 'duplicate', true);
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'empty_sale' using errcode = '22023';
  end if;
  if p_payments is null or jsonb_typeof(p_payments) <> 'array' then
    raise exception 'invalid_request' using errcode = '22023';
  end if;

  -- ---------- الزبون ----------
  if p_customer is not null and jsonb_typeof(p_customer) = 'object' then
    if p_customer ? 'id' and nullif(p_customer ->> 'id', '') is not null then
      select c.id, nullif(btrim(coalesce(c.name, '')), '') into v_customer_id, v_cust_name
        from public.customers c where c.id = (p_customer ->> 'id')::uuid and c.shop_id = v_staff.shop_id;
      if v_customer_id is null then
        raise exception 'not_found' using errcode = 'P0002';
      end if;
    elsif nullif(btrim(coalesce(p_customer ->> 'name', '')), '') is not null
       or nullif(btrim(coalesce(p_customer ->> 'phone', '')), '') is not null then
      if not app.can(v_staff.id, 'create_customer') then
        raise exception 'forbidden' using errcode = '42501';
      end if;
      v_cust_name := nullif(btrim(coalesce(p_customer ->> 'name', '')), '');
      insert into public.customers (shop_id, name, phone)
      values (v_staff.shop_id, v_cust_name, nullif(btrim(coalesce(p_customer ->> 'phone', '')), ''))
      returning id into v_customer_id;
    end if;
  end if;

  -- ---------- أسطر الدفع: التحقق ----------
  for v_pay in select * from jsonb_array_elements(p_payments) loop
    select * into v_method from public.payment_methods pm
     where pm.id = (v_pay ->> 'method_id')::uuid and pm.shop_id = v_staff.shop_id and pm.is_enabled;
    if not found or v_method.kind = 'loan_offset' then
      raise exception 'invalid_payment_method' using errcode = '22023';
    end if;
    if v_method.id = any (v_seen_methods) then
      raise exception 'duplicate_payment_method' using errcode = '22023';
    end if;
    v_seen_methods := v_seen_methods || v_method.id;
    if coalesce(jsonb_typeof(v_pay -> 'amount'), '') <> 'number' or coalesce(v_pay ->> 'amount', '') !~ '^[0-9]+$' or (v_pay ->> 'amount')::bigint <= 0 then
      raise exception 'invalid_amount' using errcode = '22023';
    end if;
    v_paid := v_paid + (v_pay ->> 'amount')::bigint;
    if v_method.kind = 'debt' then
      v_debt_amt := (v_pay ->> 'amount')::integer;
    elsif v_method.kind = 'trade_in' then
      v_trade_amt := (v_pay ->> 'amount')::integer;
    end if;
  end loop;

  -- البيع بالدين: اسم الزبون إجباري (القسم 2.8)
  if v_debt_amt > 0 and v_cust_name is null then
    raise exception 'customer_name_required' using errcode = '22023';
  end if;

  -- المبادلة: للمالك وللبائع الذي عنده can_buy_used (القسم 2.9)
  if v_trade_amt > 0 then
    if not app.can(v_staff.id, 'buy_used') then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    if p_trade_in is null or jsonb_typeof(p_trade_in) <> 'object' then
      raise exception 'trade_in_required' using errcode = '22023';
    end if;
  elsif p_trade_in is not null and jsonb_typeof(p_trade_in) = 'object' then
    raise exception 'trade_in_payment_required' using errcode = '22023';
  end if;

  -- ---------- رقم الوصل والبيعة ----------
  update public.shops set last_receipt_no = last_receipt_no + 1
   where id = v_staff.shop_id returning last_receipt_no into v_receipt_no;

  insert into public.sales (shop_id, client_id, receipt_no, customer_id, staff_id, total, status, note)
  values (v_staff.shop_id, p_client_id, v_receipt_no, v_customer_id, v_staff.id, 0, 'completed',
          nullif(btrim(coalesce(p_note, '')), ''))
  returning id into v_sale_id;

  -- ---------- سطور المنتجات ----------
  for v_item in select * from jsonb_array_elements(p_items) loop
    if coalesce(jsonb_typeof(v_item -> 'unit_price'), '') <> 'number' or coalesce(v_item ->> 'unit_price', '') !~ '^[0-9]+$' then
      raise exception 'invalid_amount' using errcode = '22023';
    end if;
    v_price := (v_item ->> 'unit_price')::integer;
    v_warranty := nullif(v_item ->> 'warranty_until', '')::date;
    if v_warranty is not null and v_warranty < current_date then
      raise exception 'invalid_warranty' using errcode = '22023';
    end if;

    if v_item ->> 'type' = 'phone' then
      select * into v_phone from public.phones p
       where p.id = (v_item ->> 'phone_id')::uuid and p.shop_id = v_staff.shop_id
       for update;
      -- نفس الهاتف مرتين في البيعة (قبل فحص الحالة، لأن السطر الأول جعله «مباعاً»)
      if found and v_phone.id = any (v_seen_phones) then
        raise exception 'duplicate_phone: %', v_phone.imei using errcode = '22023';
      end if;
      if not found or v_phone.status <> 'in_stock' then
        raise exception 'phone_not_in_stock: %', coalesce(v_phone.imei, '') using errcode = 'P0001';
      end if;
      v_seen_phones := v_seen_phones || v_phone.id;

      -- ضريبة الهاتف إن دفعها المحل: تخرج من رصيد الطريقة المختارة (القسم 2.8)
      v_tax := 0;
      if nullif(v_item ->> 'tax', '') is not null then
        if (v_item ->> 'tax') !~ '^[0-9]+$' then
          raise exception 'invalid_amount' using errcode = '22023';
        end if;
        v_tax := (v_item ->> 'tax')::integer;
      end if;
      if v_tax > 0 then
        select * into v_method from public.payment_methods pm
         where pm.id = (v_item ->> 'tax_method_id')::uuid and pm.shop_id = v_staff.shop_id
           and pm.is_enabled and pm.kind in ('cash', 'app');
        if not found then
          raise exception 'tax_method_required' using errcode = '22023';
        end if;
      end if;

      -- التكلفة تُنسخ لحظة البيع (القسم 2.14)
      insert into public.sale_items (shop_id, sale_id, phone_id, quantity, unit_price, cost, tax, warranty_until)
      values (v_staff.shop_id, v_sale_id, v_phone.id, 1, v_price, v_phone.cost, v_tax, v_warranty)
      returning id into v_item_id;

      update public.phones set status = 'sold' where id = v_phone.id;
      insert into public.stock_movements (shop_id, kind, phone_id, quantity, sale_id, sale_item_id, staff_id)
      values (v_staff.shop_id, 'sale', v_phone.id, -1, v_sale_id, v_item_id, v_staff.id);

      if v_tax > 0 then
        insert into public.transactions (shop_id, type, direction, amount, payment_method_id, sale_id, customer_id, staff_id)
        values (v_staff.shop_id, 'phone_tax', 'out', v_tax, v_method.id, v_sale_id, v_customer_id, v_staff.id);
      end if;

      v_total := v_total + v_price;

    elsif v_item ->> 'type' = 'accessory' then
      if coalesce(v_item ->> 'quantity', '') !~ '^[0-9]+$' or (v_item ->> 'quantity')::integer <= 0 then
        raise exception 'invalid_quantity' using errcode = '22023';
      end if;
      v_qty := (v_item ->> 'quantity')::integer;
      select a.name into v_acc_name from public.accessories a
       where a.id = (v_item ->> 'accessory_id')::uuid and a.shop_id = v_staff.shop_id;
      if v_acc_name is null then
        raise exception 'not_found' using errcode = 'P0002';
      end if;

      insert into public.sale_items (shop_id, sale_id, accessory_id, quantity, unit_price, cost, warranty_until)
      values (v_staff.shop_id, v_sale_id, (v_item ->> 'accessory_id')::uuid, v_qty, v_price, null, v_warranty)
      returning id into v_item_id;

      -- من أقدم دفعة أولاً (القسم 2.6)
      v_left := v_qty;
      v_line_cost := 0;
      v_cost_known := true;
      for v_batch in
        select b.id, b.quantity_remaining, b.unit_cost from public.accessory_batches b
         where b.accessory_id = (v_item ->> 'accessory_id')::uuid and b.shop_id = v_staff.shop_id
           and b.quantity_remaining > 0
         order by b.received_at, b.id
         for update
      loop
        exit when v_left = 0;
        v_take := least(v_left, v_batch.quantity_remaining);
        update public.accessory_batches set quantity_remaining = quantity_remaining - v_take where id = v_batch.id;
        insert into public.sale_item_batches (shop_id, sale_item_id, batch_id, quantity, unit_cost)
        values (v_staff.shop_id, v_item_id, v_batch.id, v_take, v_batch.unit_cost);
        insert into public.stock_movements (shop_id, kind, batch_id, quantity, sale_id, sale_item_id, staff_id)
        values (v_staff.shop_id, 'sale', v_batch.id, -v_take, v_sale_id, v_item_id, v_staff.id);
        if v_batch.unit_cost is null then
          v_cost_known := false;
        else
          v_line_cost := v_line_cost + v_take::bigint * v_batch.unit_cost;
        end if;
        v_left := v_left - v_take;
      end loop;
      if v_left > 0 then
        raise exception 'insufficient_stock: %', v_acc_name using errcode = 'P0001';
      end if;

      -- السطر كله «بلا تكلفة» إن خرج جزء منه من دفعة بلا تكلفة (القسم 11.6)
      update public.sale_items set cost = case when v_cost_known then v_line_cost::integer end where id = v_item_id;
      v_total := v_total + v_price::bigint * v_qty;
    else
      raise exception 'invalid_request' using errcode = '22023';
    end if;
  end loop;

  -- مجموع أسطر الدفع = مجموع البيعة (القسم 2.8)
  if v_paid <> v_total then
    raise exception 'payments_mismatch' using errcode = '22023';
  end if;
  update public.sales set total = v_total::integer where id = v_sale_id;

  -- ---------- الهاتف المقابل (المبادلة) ----------
  if v_trade_amt > 0 then
    v_old_imei := btrim(coalesce(p_trade_in ->> 'imei', ''));
    v_old_imei2 := nullif(btrim(coalesce(p_trade_in ->> 'imei2', '')), '');
    if not app.imei_is_valid(v_old_imei) then
      raise exception 'invalid_imei: %', v_old_imei using errcode = '22023';
    end if;
    if v_old_imei2 is not null and (not app.imei_is_valid(v_old_imei2) or v_old_imei2 = v_old_imei) then
      raise exception 'invalid_imei: %', v_old_imei2 using errcode = '22023';
    end if;
    if exists (
      select 1 from public.phones p
       where p.shop_id = v_staff.shop_id and p.status = 'in_stock'
         and (p.imei in (v_old_imei, v_old_imei2) or p.imei2 in (v_old_imei, v_old_imei2))
    ) then
      raise exception 'imei_in_stock: %', v_old_imei using errcode = '23505';
    end if;

    -- يدخل المخزون بقيمته كتكلفة (القسم 2.9)
    insert into public.phones (shop_id, model_id, imei, imei2, color, condition, condition_note, source, cost, status, added_by)
    values (v_staff.shop_id, (p_trade_in ->> 'model_id')::uuid, v_old_imei, v_old_imei2,
            nullif(btrim(coalesce(p_trade_in ->> 'color', '')), ''), 'used',
            nullif(btrim(coalesce(p_trade_in ->> 'condition_note', '')), ''),
            'trade_in', v_trade_amt, 'in_stock', v_staff.id)
    returning id into v_old_phone_id;
    insert into public.stock_movements (shop_id, kind, phone_id, quantity, sale_id, staff_id)
    values (v_staff.shop_id, 'trade_in', v_old_phone_id, 1, v_sale_id, v_staff.id);
  end if;

  -- ---------- أسطر الدفع: التسجيل ----------
  for v_pay in select * from jsonb_array_elements(p_payments) loop
    insert into public.transactions (shop_id, type, direction, amount, payment_method_id, sale_id, customer_id, reference_no, staff_id)
    values (v_staff.shop_id, 'sale_payment', 'in', (v_pay ->> 'amount')::integer, (v_pay ->> 'method_id')::uuid,
            v_sale_id, v_customer_id, nullif(btrim(coalesce(v_pay ->> 'reference_no', '')), ''), v_staff.id);
  end loop;

  -- ---------- الدين ----------
  if v_debt_amt > 0 then
    insert into public.debts (shop_id, kind, customer_id, sale_id, amount, remaining, due_date, status, note, created_by)
    values (v_staff.shop_id, 'sale', v_customer_id, v_sale_id, v_debt_amt, v_debt_amt,
            nullif(p_debt ->> 'due_date', '')::date, 'open',
            nullif(btrim(coalesce(p_debt ->> 'note', '')), ''), v_staff.id);
  end if;

  return jsonb_build_object('sale_id', v_sale_id, 'receipt_no', v_receipt_no, 'duplicate', false);
end;
$$;

-- «احفظ الزبون» بعد الوصل (القسم 2.8). في البيع غير الآجل يكفي رقم الهاتف، والاسم اختياري.
create function public.attach_customer(p_sale_id uuid, p_customer_id uuid, p_name text, p_phone text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
  v_sale  public.sales%rowtype;
  v_cust  uuid := p_customer_id;
begin
  v_staff := app.require('sell');
  select * into v_sale from public.sales s where s.id = p_sale_id and s.shop_id = v_staff.shop_id for update;
  if not found or v_sale.status = 'voided' then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_sale.customer_id is not null then
    raise exception 'customer_already_set' using errcode = '22023';
  end if;

  if v_cust is null then
    if nullif(btrim(coalesce(p_name, '')), '') is null and nullif(btrim(coalesce(p_phone, '')), '') is null then
      raise exception 'customer_name_or_phone_required' using errcode = '22023';
    end if;
    if not app.can(v_staff.id, 'create_customer') then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    insert into public.customers (shop_id, name, phone)
    values (v_staff.shop_id, nullif(btrim(coalesce(p_name, '')), ''), nullif(btrim(coalesce(p_phone, '')), ''))
    returning id into v_cust;
  elsif not exists (select 1 from public.customers c where c.id = v_cust and c.shop_id = v_staff.shop_id) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  update public.sales set customer_id = v_cust where id = v_sale.id;
  update public.transactions set customer_id = v_cust where sale_id = v_sale.id and customer_id is null;
  return v_cust;
end;
$$;

-- ============================================================
-- 2) الوصل
-- ============================================================

-- كل ما يحتاجه الوصل، بلا تكلفة (القسم 2.8). لأي بائع من نفس المحل.
-- اللغة: لغة البائع الذي أصدر البيعة (القسم 1).
create function public.get_receipt(p_sale_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_shop_id uuid := app.current_shop_id();
  v_sale public.sales%rowtype;
begin
  select * into v_sale from public.sales s where s.id = p_sale_id and s.shop_id = v_shop_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'sale', jsonb_build_object(
      'id', v_sale.id, 'receipt_no', v_sale.receipt_no, 'sold_at', v_sale.sold_at,
      'total', v_sale.total, 'status', v_sale.status, 'note', v_sale.note
    ),
    'shop', (select jsonb_build_object('name', s.name, 'phone', s.owner_phone, 'city', s.city)
               from public.shops s where s.id = v_shop_id),
    'staff', (select jsonb_build_object('display_name', st.display_name, 'locale', st.locale)
                from public.staff st where st.id = v_sale.staff_id),
    'customer', (select jsonb_build_object('name', c.name, 'phone', c.phone)
                   from public.customers c where c.id = v_sale.customer_id),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'kind', case when i.phone_id is not null then 'phone' else 'accessory' end,
               'label', coalesce(m.brand || ' ' || m.name || ' ' || m.storage, a.name),
               'imei', p.imei,
               'quantity', i.quantity,
               'unit_price', i.unit_price,
               'line_total', i.unit_price * i.quantity,
               'warranty_until', i.warranty_until
             ) order by (i.phone_id is null), coalesce(m.brand || ' ' || m.name || ' ' || m.storage, a.name), p.imei)
        from public.sale_items i
        left join public.phones p on p.id = i.phone_id
        left join public.models m on m.id = p.model_id
        left join public.accessories a on a.id = i.accessory_id
       where i.sale_id = v_sale.id
    ), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object(
               'code', pm.code, 'name', pm.name, 'kind', pm.kind,
               'amount', t.amount, 'reference_no', t.reference_no
             ) order by pm.sort_order)
        from public.transactions t
        join public.payment_methods pm on pm.id = t.payment_method_id
       where t.sale_id = v_sale.id and t.type = 'sale_payment' and t.voided_at is null
    ), '[]'::jsonb),
    'debt_remaining', coalesce((
      select sum(d.remaining)::integer from public.debts d
       where d.sale_id = v_sale.id and d.status = 'open'
    ), 0)
  );
end;
$$;

-- آخر المبيعات لإعادة فتح الوصل (القسم 11.6). بلا تكلفة.
create function public.recent_sales(p_limit integer default 50)
returns table (
  id uuid, receipt_no integer, sold_at timestamptz, total integer, status public.sale_status,
  staff_name text, customer_name text, customer_phone text, items_count integer
)
language sql stable security definer set search_path = '' as $$
  select s.id, s.receipt_no, s.sold_at, s.total, s.status,
         st.display_name, c.name, c.phone,
         (select count(*)::integer from public.sale_items i where i.sale_id = s.id)
    from public.sales s
    join public.staff st on st.id = s.staff_id
    left join public.customers c on c.id = s.customer_id
   where s.shop_id = app.current_shop_id()
   order by s.sold_at desc
   limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

-- ============================================================
-- 3) شراء هاتف مستعمل من زبون (القسم 2.9)
-- ============================================================

-- يدخل المخزون بتكلفة ما دُفع فيه، والمال يخرج من الطريقة المختارة. لا ربح ولا خسارة عند الشراء.
create function public.buy_used_phone(
  p_client_id      uuid,
  p_model_id       uuid,
  p_imei           text,
  p_imei2          text,
  p_color          text,
  p_condition_note text,
  p_price          integer,
  p_method_id      uuid,
  p_reference_no   text,
  p_customer       jsonb,
  p_note           text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_staff    public.staff%rowtype;
  v_imei     text := btrim(coalesce(p_imei, ''));
  v_imei2    text := nullif(btrim(coalesce(p_imei2, '')), '');
  v_customer uuid;
  v_phone_id uuid;
begin
  v_staff := app.require('buy_used');
  perform app.require_started(v_staff.shop_id);

  if p_client_id is null then
    raise exception 'invalid_request' using errcode = '22023';
  end if;
  if exists (select 1 from public.transactions t where t.client_id = p_client_id) then
    return jsonb_build_object('duplicate', true);
  end if;

  if p_price is null or p_price <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.payment_methods pm
     where pm.id = p_method_id and pm.shop_id = v_staff.shop_id and pm.is_enabled and pm.kind in ('cash', 'app')
  ) then
    raise exception 'invalid_payment_method' using errcode = '22023';
  end if;
  if not app.imei_is_valid(v_imei) then
    raise exception 'invalid_imei: %', v_imei using errcode = '22023';
  end if;
  if v_imei2 is not null and (not app.imei_is_valid(v_imei2) or v_imei2 = v_imei) then
    raise exception 'invalid_imei: %', v_imei2 using errcode = '22023';
  end if;
  if exists (
    select 1 from public.phones p
     where p.shop_id = v_staff.shop_id and p.status = 'in_stock'
       and (p.imei in (v_imei, v_imei2) or p.imei2 in (v_imei, v_imei2))
  ) then
    raise exception 'imei_in_stock: %', v_imei using errcode = '23505';
  end if;

  -- الزبون البائع (اختياري)
  if p_customer is not null and jsonb_typeof(p_customer) = 'object' then
    if nullif(p_customer ->> 'id', '') is not null then
      select c.id into v_customer from public.customers c
       where c.id = (p_customer ->> 'id')::uuid and c.shop_id = v_staff.shop_id;
      if v_customer is null then
        raise exception 'not_found' using errcode = 'P0002';
      end if;
    elsif nullif(btrim(coalesce(p_customer ->> 'name', '')), '') is not null
       or nullif(btrim(coalesce(p_customer ->> 'phone', '')), '') is not null then
      insert into public.customers (shop_id, name, phone)
      values (v_staff.shop_id, nullif(btrim(coalesce(p_customer ->> 'name', '')), ''),
              nullif(btrim(coalesce(p_customer ->> 'phone', '')), ''))
      returning id into v_customer;
    end if;
  end if;

  insert into public.phones (shop_id, model_id, imei, imei2, color, condition, condition_note, source, cost, status, added_by)
  values (v_staff.shop_id, p_model_id, v_imei, v_imei2, nullif(btrim(coalesce(p_color, '')), ''), 'used',
          nullif(btrim(coalesce(p_condition_note, '')), ''), 'customer_purchase', p_price, 'in_stock', v_staff.id)
  returning id into v_phone_id;

  insert into public.stock_movements (shop_id, kind, phone_id, quantity, staff_id, note)
  values (v_staff.shop_id, 'customer_purchase', v_phone_id, 1, v_staff.id, nullif(btrim(coalesce(p_note, '')), ''));

  insert into public.transactions (shop_id, client_id, type, direction, amount, payment_method_id, customer_id, reference_no, note, staff_id)
  values (v_staff.shop_id, p_client_id, 'used_phone_purchase', 'out', p_price, p_method_id, v_customer,
          nullif(btrim(coalesce(p_reference_no, '')), ''), nullif(btrim(coalesce(p_note, '')), ''), v_staff.id);

  return jsonb_build_object('phone_id', v_phone_id, 'duplicate', false);
end;
$$;

-- ============================================================
-- 4) الصلاحيات
-- ============================================================

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.create_sale(uuid, jsonb, jsonb, jsonb, jsonb, jsonb, text)',
    'public.attach_customer(uuid, uuid, text, text)',
    'public.get_receipt(uuid)',
    'public.recent_sales(integer)',
    'public.buy_used_phone(uuid, uuid, text, text, text, text, integer, uuid, text, jsonb, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;

commit;

-- ملف مُولَّد تلقائياً بـ scripts/bundle-migrations.mjs — لا تعدّله يدوياً.
-- الملفات: 20261202000025_offline.sql … 20261202000025_offline.sql (1)
-- طريقة الاستعمال: انسخ الملف كاملاً والصقه في Supabase ← SQL Editor ← Run.
-- كله في transaction واحدة: إن ظهر خطأ لا يُطبَّق أي شيء.

begin;

-- ============================================================
-- 20261202000025_offline.sql
-- ============================================================
-- المرحلة 11 — العمل عند انقطاع الإنترنت (القسم 2.18، 11.14). يُلصق بعد المرحلة 10.
--
-- العمليات المسموحة بلا إنترنت (البيع بلا مبادلة، والمصروف، والخدمة، وسداد الدين) تُحفظ في الجهاز،
-- وتُرسل عند عودة الاتصال عبر public.submit_offline. الدالة تستدعي نفس دوال العمليات بلا تغيير
-- (ومعها كل التحقق وclient_id ضد التكرار، السيناريو 11)، ثم تضع للعملية وقت حدوثها في الجهاز.

-- ============================================================
-- 1) وقت الوصول
-- ============================================================

-- العملية التي سُجّلت بلا إنترنت: sold_at / created_at = وقت حدوثها، وreceived_at = وقت وصولها إلى الخادم.
-- قاعدة الإلغاء خلال 15 دقيقة للبائع تُحسب من وقت الوصول (11.14). العمليات العادية: received_at فارغ.
alter table public.sales add column received_at timestamptz;
alter table public.transactions add column received_at timestamptz;

-- ============================================================
-- 2) إرسال عملية سُجّلت بلا إنترنت
-- ============================================================

-- p_kind: sale | expense | service | debt_payment. p_args: نفس معاملات الدالة الأصلية (بلا p_).
-- p_occurred_at: وقت حدوثها في الجهاز. يُقبل إن لم يتأخر أكثر من 72 ساعة ولم يكن في المستقبل، وإلا فوقت الوصول.
-- البيعة بلا إنترنت بلا مبادلة (11.14).
create function public.submit_offline(p_kind text, p_occurred_at timestamptz, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_staff  uuid := auth.uid();
  v_shop   uuid := app.current_shop_id();
  v_now    timestamptz := now();
  v_at     timestamptz;
  v_result jsonb;
  a        jsonb := coalesce(p_args, '{}'::jsonb);
begin
  if v_shop is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if jsonb_typeof(a) <> 'object' or nullif(a ->> 'client_id', '') is null then
    raise exception 'invalid_request' using errcode = '22023';
  end if;

  v_at := case when p_occurred_at is not null and p_occurred_at <= v_now and p_occurred_at >= v_now - interval '72 hours'
               then p_occurred_at else v_now end;

  if p_kind = 'sale' then
    if a ? 'trade_in' and jsonb_typeof(a -> 'trade_in') <> 'null' then
      raise exception 'offline_not_allowed' using errcode = '22023';
    end if;
    v_result := public.create_sale((a ->> 'client_id')::uuid, a -> 'items', a -> 'payments',
                                   nullif(a -> 'customer', 'null'::jsonb), nullif(a -> 'debt', 'null'::jsonb),
                                   null, a ->> 'note');
  elsif p_kind = 'expense' then
    v_result := public.record_expense((a ->> 'client_id')::uuid, (a ->> 'category_id')::uuid, a -> 'payments',
                                      nullif(a ->> 'staff_subject', '')::uuid, a ->> 'note');
  elsif p_kind = 'service' then
    v_result := public.record_service((a ->> 'client_id')::uuid, (a ->> 'amount')::integer, (a ->> 'method_id')::uuid,
                                      a ->> 'reference_no', a ->> 'note',
                                      nullif(a ->> 'cost', '')::integer, nullif(a ->> 'cost_method_id', '')::uuid);
  elsif p_kind = 'debt_payment' then
    v_result := public.record_debt_payment((a ->> 'client_id')::uuid, (a ->> 'customer_id')::uuid, (a ->> 'amount')::integer,
                                           (a ->> 'method_id')::uuid, a ->> 'reference_no', a ->> 'note');
  else
    raise exception 'invalid_request' using errcode = '22023';
  end if;

  -- أُرسلت من قبل (client_id): لا شيء جديد (السيناريو 11)
  if coalesce((v_result ->> 'duplicate')::boolean, false) or v_at = v_now then
    return v_result;
  end if;

  -- وقت الحدوث لكل ما أنشأته العملية في هذه الـ transaction (now() ثابت داخلها).
  update public.sales set sold_at = v_at, received_at = v_now
   where shop_id = v_shop and staff_id = v_staff and sold_at = v_now;
  update public.transactions set created_at = v_at, received_at = v_now
   where shop_id = v_shop and staff_id = v_staff and created_at = v_now;
  update public.stock_movements set created_at = v_at
   where shop_id = v_shop and staff_id = v_staff and created_at = v_now;
  update public.debts set created_at = v_at
   where shop_id = v_shop and created_by = v_staff and created_at = v_now;

  return v_result || jsonb_build_object('occurred_at', v_at);
end;
$$;
revoke all on function public.submit_offline(text, timestamptz, jsonb) from public, anon;
grant execute on function public.submit_offline(text, timestamptz, jsonb) to authenticated;

-- ============================================================
-- 3) الإلغاء: 15 دقيقة من وقت الوصول (11.14)
-- ============================================================
-- نفس الدالتين بلا أي تغيير آخر، إلا الوقت الذي يُمرَّر لقاعدة الـ 15 دقيقة.

create or replace function public.void_sale(p_sale_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_sale  public.sales%rowtype;
  v_staff public.staff%rowtype;
  v_si    record;
  v_sb    record;
  v_trade public.phones%rowtype;
begin
  select * into v_sale from public.sales s where s.id = p_sale_id and s.shop_id = app.current_shop_id() for update;
  if not found or v_sale.status = 'voided' then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  v_staff := app.require_void(v_sale.staff_id, coalesce(v_sale.received_at, v_sale.sold_at), p_reason);

  if exists (select 1 from public.sale_returns r where r.sale_id = v_sale.id and r.voided_at is null) then
    raise exception 'void_returns_first' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.debts d
      join public.debt_allocations a on a.debt_id = d.id
      join public.transactions t on t.id = a.transaction_id
     where d.sale_id = v_sale.id and t.voided_at is null
  ) then
    raise exception 'void_debt_payments_first' using errcode = '22023';
  end if;

  select p.* into v_trade from public.stock_movements sm join public.phones p on p.id = sm.phone_id
   where sm.sale_id = v_sale.id and sm.kind = 'trade_in' for update of p;
  if found then
    if v_trade.status <> 'in_stock' then
      raise exception 'trade_in_phone_sold' using errcode = '22023';
    end if;
    update public.phones set status = 'voided' where id = v_trade.id;
    insert into public.stock_movements (shop_id, kind, phone_id, quantity, sale_id, staff_id, note)
    values (v_sale.shop_id, 'void', v_trade.id, -1, v_sale.id, v_staff.id, p_reason);
  end if;

  for v_si in select * from public.sale_items i where i.sale_id = v_sale.id loop
    if v_si.phone_id is not null then
      update public.phones set status = 'in_stock' where id = v_si.phone_id;
      insert into public.stock_movements (shop_id, kind, phone_id, quantity, sale_id, sale_item_id, staff_id, note)
      values (v_sale.shop_id, 'void', v_si.phone_id, 1, v_sale.id, v_si.id, v_staff.id, p_reason);
    else
      for v_sb in select * from public.sale_item_batches sb where sb.sale_item_id = v_si.id loop
        update public.accessory_batches set quantity_remaining = quantity_remaining + v_sb.quantity where id = v_sb.batch_id;
        insert into public.stock_movements (shop_id, kind, batch_id, quantity, sale_id, sale_item_id, staff_id, note)
        values (v_sale.shop_id, 'void', v_sb.batch_id, v_sb.quantity, v_sale.id, v_si.id, v_staff.id, p_reason);
      end loop;
    end if;
  end loop;

  update public.debts set remaining = 0, status = 'cancelled' where sale_id = v_sale.id and status <> 'cancelled';
  update public.transactions
     set voided_at = now(), voided_by = v_staff.id, void_reason = btrim(p_reason)
   where sale_id = v_sale.id and voided_at is null;
  update public.sales
     set status = 'voided', voided_at = now(), voided_by = v_staff.id, void_reason = btrim(p_reason)
   where id = v_sale.id;
end;
$$;

create or replace function public.void_transaction(p_transaction_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tx     public.transactions%rowtype;
  v_staff  public.staff%rowtype;
  v_main   uuid;
  v_row    public.transactions%rowtype;
  v_alloc  record;
  v_phone  public.phones%rowtype;
  v_debt   public.debts%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  select * into v_tx from public.transactions t
   where t.id = p_transaction_id and t.shop_id = app.current_shop_id() for update;
  if not found or v_tx.voided_at is not null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_tx.type not in ('debt_payment', 'customer_deposit', 'customer_withdrawal', 'used_phone_purchase',
                       'expense', 'service', 'service_cost', 'loan', 'transfer', 'owner_withdrawal',
                       'owner_deposit', 'stock_purchase', 'reconciliation') then
    raise exception 'void_not_supported' using errcode = '22023';
  end if;
  v_staff := app.require_void(v_tx.staff_id, coalesce(v_tx.received_at, v_tx.created_at), p_reason);

  -- الحركات التي تُلغى معاً
  v_main := case
    when v_tx.type in ('expense', 'service_cost') then coalesce(v_tx.related_transaction_id, v_tx.id)
    else v_tx.id
  end;

  for v_row in
    select * from public.transactions t
     where t.voided_at is null and t.shop_id = v_tx.shop_id
       and (
         t.id = v_main
         or (v_tx.type in ('expense', 'service', 'service_cost') and t.related_transaction_id = v_main)
         or (v_tx.type = 'debt_payment' and t.related_transaction_id = v_main)                      -- الإيداع الزائد
         or (v_tx.type = 'transfer' and t.transfer_group_id = v_tx.transfer_group_id)              -- طرفا التحويل
       )
     for update
  loop
    update public.transactions set voided_at = now(), voided_by = v_staff.id, void_reason = v_reason where id = v_row.id;
    -- ما سُدّد بهذه الحركة يعود ديناً (سداد دين، أو «خصم من السلفة» في مصروف)
    for v_alloc in select a.debt_id, a.amount from public.debt_allocations a where a.transaction_id = v_row.id loop
      update public.debts set remaining = remaining + v_alloc.amount, status = 'open' where id = v_alloc.debt_id;
    end loop;
  end loop;

  if v_tx.type = 'used_phone_purchase' then
    select * into v_phone from public.phones p where p.id = v_tx.phone_id for update;
    if not found or v_phone.status <> 'in_stock' then
      raise exception 'phone_not_in_stock: %', coalesce(v_phone.imei, '') using errcode = 'P0001';
    end if;
    update public.phones set status = 'voided' where id = v_phone.id;
    insert into public.stock_movements (shop_id, kind, phone_id, quantity, staff_id, note)
    values (v_tx.shop_id, 'void', v_phone.id, -1, v_staff.id, v_reason);
  elsif v_tx.type = 'loan' then
    -- السلفة لا تُلغى إن سُدّد منها شيء (11.10)
    select * into v_debt from public.debts d where d.source_transaction_id = v_tx.id for update;
    if found then
      if exists (select 1 from public.debt_allocations a join public.transactions t on t.id = a.transaction_id
                  where a.debt_id = v_debt.id and t.voided_at is null) then
        raise exception 'loan_has_payments' using errcode = '22023';
      end if;
      update public.debts set remaining = 0, status = 'cancelled' where id = v_debt.id;
    end if;
  end if;

  -- رصيد الزبون لا يصير سالباً
  if v_tx.customer_id is not null and app.customer_credit_balance(v_tx.customer_id) < 0 then
    raise exception 'credit_already_used' using errcode = '22023';
  end if;
end;
$$;

commit;

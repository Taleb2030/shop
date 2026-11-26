-- المرحلة 1 — الزبائن، والمبيعات، وحركات المخزون، والديون، وتعديلات التكلفة. المرجع: القسم 3.2 و3.3.

create table public.customers (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid not null references public.shops (id) on delete cascade,
  name       text,  -- إجباري عند الدين (يُفرض في دوال البيع والدين)
  phone      text,
  note       text,
  created_at timestamptz not null default now(),

  constraint customers_id_shop_key unique (id, shop_id),
  constraint customers_name_or_phone check (
    nullif(btrim(name), '') is not null or nullif(btrim(phone), '') is not null
  )
);
-- منع تكرار الزبائن: البحث بالاسم والهاتف (القسم 2.8).
create index customers_shop_name_idx on public.customers (shop_id, lower(name));
create index customers_shop_phone_idx on public.customers (shop_id, phone);

create table public.sales (
  id          uuid primary key default gen_random_uuid(),
  shop_id     uuid not null references public.shops (id) on delete cascade,
  client_id   uuid not null unique,  -- من الجهاز، لمنع التكرار
  receipt_no  integer not null check (receipt_no > 0),
  customer_id uuid,
  staff_id    uuid not null,
  sold_at     timestamptz not null default now(),
  total       integer not null check (total >= 0),
  status      public.sale_status not null default 'completed',
  note        text,
  voided_at   timestamptz,
  voided_by   uuid,
  void_reason text,

  constraint sales_id_shop_key unique (id, shop_id),
  constraint sales_receipt_no_key unique (shop_id, receipt_no),
  constraint sales_customer_fk foreign key (customer_id, shop_id) references public.customers (id, shop_id),
  constraint sales_staff_fk foreign key (staff_id, shop_id) references public.staff (id, shop_id),
  constraint sales_voided_by_fk foreign key (voided_by, shop_id) references public.staff (id, shop_id),
  constraint sales_void_consistent check (
    (status = 'voided') = (voided_at is not null)
    and (voided_at is null) = (voided_by is null)
    and (voided_at is null) = (void_reason is null)
  )
);
create index sales_shop_sold_at_idx on public.sales (shop_id, sold_at desc);
create index sales_customer_idx on public.sales (customer_id);

create table public.sale_items (
  id             uuid primary key default gen_random_uuid(),
  shop_id        uuid not null references public.shops (id) on delete cascade,
  sale_id        uuid not null,
  phone_id       uuid,
  accessory_id   uuid,
  quantity       integer not null check (quantity > 0),
  unit_price     integer not null check (unit_price >= 0),  -- السعر الفعلي بعد المساومة
  cost           integer check (cost >= 0),                  -- تكلفة السطر لحظة البيع؛ null = بلا تكلفة
  tax            integer not null default 0 check (tax >= 0), -- ضريبة الهاتف إن دفعها المحل
  warranty_until date,
  returned_qty   integer not null default 0,

  constraint sale_items_id_shop_key unique (id, shop_id),
  constraint sale_items_sale_fk foreign key (sale_id, shop_id) references public.sales (id, shop_id),
  constraint sale_items_phone_fk foreign key (phone_id, shop_id) references public.phones (id, shop_id),
  constraint sale_items_accessory_fk foreign key (accessory_id, shop_id) references public.accessories (id, shop_id),
  constraint sale_items_one_product check (num_nonnulls(phone_id, accessory_id) = 1),
  constraint sale_items_phone_qty check (phone_id is null or quantity = 1),
  constraint sale_items_tax_phone_only check (phone_id is not null or tax = 0),
  constraint sale_items_returned_qty check (returned_qty between 0 and quantity)
);
create index sale_items_sale_idx on public.sale_items (sale_id);
create index sale_items_phone_idx on public.sale_items (phone_id) where phone_id is not null;
create index sale_items_accessory_idx on public.sale_items (accessory_id) where accessory_id is not null;

-- من أي دفعة خرجت الإكسسوارات، لإعادتها إليها عند الإرجاع.
create table public.sale_item_batches (
  id           uuid primary key default gen_random_uuid(),
  shop_id      uuid not null references public.shops (id) on delete cascade,
  sale_item_id uuid not null,
  batch_id     uuid not null,
  quantity     integer not null check (quantity > 0),
  unit_cost    integer check (unit_cost >= 0),

  constraint sale_item_batches_key unique (sale_item_id, batch_id),
  constraint sale_item_batches_item_fk foreign key (sale_item_id, shop_id) references public.sale_items (id, shop_id),
  constraint sale_item_batches_batch_fk foreign key (batch_id, shop_id) references public.accessory_batches (id, shop_id)
);
create index sale_item_batches_batch_idx on public.sale_item_batches (batch_id);

create table public.stock_movements (
  id           uuid primary key default gen_random_uuid(),
  shop_id      uuid not null references public.shops (id) on delete cascade,
  kind         public.stock_movement_kind not null,
  phone_id     uuid,
  batch_id     uuid,
  quantity     integer not null check (quantity <> 0),  -- موجب = دخول، سالب = خروج
  sale_id      uuid,
  sale_item_id uuid,
  staff_id     uuid not null,
  note         text,
  created_at   timestamptz not null default now(),

  constraint stock_movements_one_target check (num_nonnulls(phone_id, batch_id) = 1),
  constraint stock_movements_phone_fk foreign key (phone_id, shop_id) references public.phones (id, shop_id),
  constraint stock_movements_batch_fk foreign key (batch_id, shop_id) references public.accessory_batches (id, shop_id),
  constraint stock_movements_sale_fk foreign key (sale_id, shop_id) references public.sales (id, shop_id),
  constraint stock_movements_sale_item_fk foreign key (sale_item_id, shop_id) references public.sale_items (id, shop_id),
  constraint stock_movements_staff_fk foreign key (staff_id, shop_id) references public.staff (id, shop_id)
);
create index stock_movements_shop_created_idx on public.stock_movements (shop_id, created_at desc);
create index stock_movements_phone_idx on public.stock_movements (phone_id) where phone_id is not null;
create index stock_movements_batch_idx on public.stock_movements (batch_id) where batch_id is not null;

create table public.debts (
  id              uuid primary key default gen_random_uuid(),
  shop_id         uuid not null references public.shops (id) on delete cascade,
  kind            public.debt_kind not null,
  customer_id     uuid,  -- المدين إن كان شخصاً
  staff_debtor_id uuid,  -- المدين إن كان بائعاً (سلفة)
  sale_id         uuid,  -- للبيعات فقط
  amount          integer not null check (amount > 0),
  remaining       integer not null,
  due_date        date,
  status          public.debt_status not null default 'open',
  note            text,
  created_at      timestamptz not null default now(),  -- للافتتاحي: التاريخ الأصلي
  created_by      uuid not null,

  constraint debts_id_shop_key unique (id, shop_id),
  constraint debts_customer_fk foreign key (customer_id, shop_id) references public.customers (id, shop_id),
  constraint debts_staff_debtor_fk foreign key (staff_debtor_id, shop_id) references public.staff (id, shop_id),
  constraint debts_sale_fk foreign key (sale_id, shop_id) references public.sales (id, shop_id),
  constraint debts_created_by_fk foreign key (created_by, shop_id) references public.staff (id, shop_id),
  constraint debts_one_debtor check (num_nonnulls(customer_id, staff_debtor_id) = 1),
  constraint debts_sale_link check ((kind = 'sale') = (sale_id is not null)),
  constraint debts_staff_debtor_is_loan check (staff_debtor_id is null or kind = 'loan'),
  constraint debts_remaining_range check (remaining between 0 and amount),
  constraint debts_paid_means_zero check (status <> 'paid' or remaining = 0)
);
-- السداد من الأقدم أولاً.
create index debts_customer_open_idx on public.debts (shop_id, customer_id, created_at) where status = 'open';
create index debts_staff_open_idx on public.debts (shop_id, staff_debtor_id, created_at) where status = 'open';
create index debts_sale_idx on public.debts (sale_id) where sale_id is not null;

create table public.cost_edits (
  id        uuid primary key default gen_random_uuid(),
  shop_id   uuid not null references public.shops (id) on delete cascade,
  phone_id  uuid,
  batch_id  uuid,
  old_cost  integer,
  new_cost  integer not null check (new_cost >= 0),
  edited_by uuid not null,
  edited_at timestamptz not null default now(),

  constraint cost_edits_one_target check (num_nonnulls(phone_id, batch_id) = 1),
  constraint cost_edits_phone_fk foreign key (phone_id, shop_id) references public.phones (id, shop_id),
  constraint cost_edits_batch_fk foreign key (batch_id, shop_id) references public.accessory_batches (id, shop_id),
  constraint cost_edits_edited_by_fk foreign key (edited_by, shop_id) references public.staff (id, shop_id)
);
create index cost_edits_shop_idx on public.cost_edits (shop_id, edited_at desc);

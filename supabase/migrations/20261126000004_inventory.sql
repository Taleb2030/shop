-- المرحلة 1 — البضاعة: الموديلات، والهواتف، والإكسسوارات ودفعاتها. المرجع: القسم 3.2.

create table public.models (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid references public.shops (id) on delete cascade,  -- null = القائمة العامة
  brand      text not null check (length(btrim(brand)) > 0),
  name       text not null check (length(btrim(name)) > 0),
  storage    text not null check (length(btrim(storage)) > 0),
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),

  constraint models_unique unique nulls not distinct (brand, name, storage, shop_id)
);
create index models_shop_idx on public.models (shop_id);

create table public.phones (
  id              uuid primary key default gen_random_uuid(),
  shop_id         uuid not null references public.shops (id) on delete cascade,
  model_id        uuid not null references public.models (id),
  imei            text not null check (imei ~ '^[0-9]{15}$'),
  imei2           text check (imei2 ~ '^[0-9]{15}$'),
  color           text,
  condition       public.phone_condition not null default 'new',
  condition_note  text,
  source          public.phone_source not null,
  cost            integer check (cost >= 0),             -- null = بلا تكلفة بعد
  suggested_price integer check (suggested_price >= 0),
  status          public.phone_status not null default 'in_stock',
  received_at     timestamptz not null default now(),
  added_by        uuid not null,
  created_at      timestamptz not null default now(),

  constraint phones_id_shop_key unique (id, shop_id),
  constraint phones_added_by_fk foreign key (added_by, shop_id) references public.staff (id, shop_id)
);

-- حماية: نفس IMEI لا يوجد مرتين «في المخزون» في نفس المحل (القسم 2.5).
create unique index phones_imei_in_stock_key on public.phones (shop_id, imei) where status = 'in_stock';
create index phones_shop_model_status_idx on public.phones (shop_id, model_id, status);
create index phones_shop_imei_idx on public.phones (shop_id, imei);

-- الموديل يجب أن يكون عاماً أو خاصاً بنفس المحل.
create function app.check_phone_model() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.models m
    where m.id = new.model_id and (m.shop_id is null or m.shop_id = new.shop_id)
  ) then
    raise exception 'model_not_available' using errcode = '23503';
  end if;
  return new;
end;
$$;

create trigger phones_check_model
  before insert or update of model_id, shop_id on public.phones
  for each row execute function app.check_phone_model();

create table public.accessories (
  id              uuid primary key default gen_random_uuid(),
  shop_id         uuid not null references public.shops (id) on delete cascade,
  name            text not null check (length(btrim(name)) > 0),
  category        text not null check (length(btrim(category)) > 0),
  suggested_price integer check (suggested_price >= 0),
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),

  constraint accessories_id_shop_key unique (id, shop_id)
);
create index accessories_shop_idx on public.accessories (shop_id);

-- كل عملية شراء = دفعة منفصلة. لا متوسط (القسم 2.6).
create table public.accessory_batches (
  id                 uuid primary key default gen_random_uuid(),
  shop_id            uuid not null references public.shops (id) on delete cascade,
  accessory_id       uuid not null,
  quantity_initial   integer not null check (quantity_initial > 0),
  quantity_remaining integer not null check (quantity_remaining >= 0),
  unit_cost          integer check (unit_cost >= 0),  -- null = بلا تكلفة بعد
  received_at        timestamptz not null default now(),
  note               text,
  added_by           uuid not null,

  constraint accessory_batches_id_shop_key unique (id, shop_id),
  constraint accessory_batches_accessory_fk foreign key (accessory_id, shop_id) references public.accessories (id, shop_id),
  constraint accessory_batches_added_by_fk foreign key (added_by, shop_id) references public.staff (id, shop_id)
);
-- البيع يُخصم من أقدم دفعة أولاً.
create index accessory_batches_fifo_idx on public.accessory_batches (accessory_id, received_at, id)
  where quantity_remaining > 0;
create index accessory_batches_shop_idx on public.accessory_batches (shop_id);

-- Daftar barang jualan: each event's list of sale items, live on the server
-- (2026-12-01, branch prototype/sale-items). Run after 0018.
--
-- The jastiper's app keeps the list itself (photos stay on the phone); this
-- table holds only what a customer's order form needs: the form's event
-- details and, per item, its code, name and price as shown. Item links in
-- WhatsApp captions point here, app.justipers.com/o#c.<id>.<kode>, so every
-- link always shows the current list and prices, and sharing an item stores
-- nothing new.
--
-- One row per event. Only for events whose order form is published (the
-- 1-token charge in shop_event_charges), so the list can't skip that token.

create table public.shop_sale_catalogs (
  -- Public id used in links; random, 10 characters.
  id text primary key check (id ~ '^[A-Za-z0-9]{10}$'),
  shop_id uuid not null references public.shops (id) on delete cascade,
  event_id text not null check (char_length(event_id) between 1 and 80),
  -- The order form's event details, encoded as in lib/order-form-link.ts ("1.…").
  form text not null check (char_length(form) between 3 and 4000),
  -- [{ "kode": "A01", "nama": "...", "harga": "IDR 96.000" }, ...]
  items jsonb not null default '[]'::jsonb check (
    jsonb_typeof(items) = 'array' and octet_length(items::text) <= 60000
  ),
  updated_at timestamptz not null default now(),
  unique (shop_id, event_id)
);

alter table public.shop_sale_catalogs enable row level security;
revoke all on table public.shop_sale_catalogs from anon, authenticated;

-- Creates or replaces the event's list; returns its public id (the same id
-- every time for the same event). Any shop member may call it, but only for
-- a published event.
create function public.shopper_save_sale_catalog(p_event_id text, p_form text, p_items jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shop uuid := public.shopper_my_shop_id();
  v_id text;
  v_items jsonb := '[]'::jsonb;
  v_item jsonb;
  v_alphabet constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  v_bytes bytea;
  i int;
begin
  if v_shop is null then
    raise exception 'no_shop';
  end if;
  if p_event_id is null or char_length(p_event_id) not between 1 and 80 then
    raise exception 'invalid_event';
  end if;
  if p_form is null or p_form !~ '^1\.' or char_length(p_form) > 4000 then
    raise exception 'invalid_form';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 300 then
    raise exception 'invalid_items';
  end if;
  if not exists (
    select 1 from public.shop_event_charges c
    where c.shop_id = v_shop and c.event_id = p_event_id
      and c.kind = 'publish' and c.refunded_at is null
  ) then
    raise exception 'not_published';
  end if;

  -- Keep only well-formed items, trimmed to sane lengths.
  for v_item in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) = 'object'
      and coalesce(v_item ->> 'kode', '') ~ '^[A-Za-z0-9]{1,10}$'
      and jsonb_typeof(v_item -> 'nama') = 'string'
      and jsonb_typeof(v_item -> 'harga') = 'string'
    then
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'kode', v_item ->> 'kode',
        'nama', left(v_item ->> 'nama', 120),
        'harga', left(v_item ->> 'harga', 40)
      ));
    end if;
  end loop;

  update public.shop_sale_catalogs c
  set form = p_form, items = v_items, updated_at = now()
  where c.shop_id = v_shop and c.event_id = p_event_id
  returning c.id into v_id;
  if v_id is not null then
    return v_id;
  end if;

  loop
    -- Random bytes from gen_random_uuid(), skipping its fixed version bits
    -- (as in 0016).
    v_bytes := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    v_id := '';
    foreach i in array array[0, 1, 2, 3, 4, 5, 7, 9, 10, 11] loop
      v_id := v_id || substr(v_alphabet, (get_byte(v_bytes, i) % 62) + 1, 1);
    end loop;
    begin
      insert into public.shop_sale_catalogs (id, shop_id, event_id, form, items)
      values (v_id, v_shop, p_event_id, p_form, v_items);
      return v_id;
    exception when unique_violation then
      -- Another device saved this event's list meanwhile: update that one.
      update public.shop_sale_catalogs c
      set form = p_form, items = v_items, updated_at = now()
      where c.shop_id = v_shop and c.event_id = p_event_id
      returning c.id into v_id;
      if v_id is not null then
        return v_id;
      end if;
      -- Otherwise the random id collided; try another.
    end;
  end loop;
end;
$$;

-- For the public order form: the list behind a link id, or null.
create function public.shopper_get_sale_catalog(p_id text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('form', c.form, 'items', c.items)
  from public.shop_sale_catalogs c
  where p_id ~ '^[A-Za-z0-9]{10}$' and c.id = p_id;
$$;

revoke execute on function public.shopper_save_sale_catalog(text, text, jsonb) from public, anon;
revoke execute on function public.shopper_get_sale_catalog(text) from public;
grant execute on function public.shopper_save_sale_catalog(text, text, jsonb) to authenticated;
grant execute on function public.shopper_get_sale_catalog(text) to anon, authenticated;

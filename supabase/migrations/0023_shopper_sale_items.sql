-- Daftar barang jualan saved to the account (2026-12-04, branch
-- prototype/sale-items). Run after 0022.
--
-- Until now the list lived only in the browser it was made in, so it looked
-- empty after logging in on another phone, another browser, or the home
-- screen app. This keeps each event's list on the server for the shop:
-- names, prices, fee and codes. Photos are NOT stored here; they stay on
-- the phone that took them (user's choice, to save storage).
--
-- One row per event. `items` holds every item ever made at the event, with
-- deleted ones kept as {"id", "deleted": true, "diubah"} so a delete on one
-- phone isn't undone by another; the app merges per item by `diubah`.
-- Unlike shop_sale_catalogs (0019), no published order form is needed.

create table public.shop_sale_items (
  shop_id uuid not null references public.shops (id) on delete cascade,
  event_id text not null check (char_length(event_id) between 1 and 80),
  items jsonb not null default '[]'::jsonb check (
    jsonb_typeof(items) = 'array' and octet_length(items::text) <= 400000
  ),
  updated_at timestamptz not null default now(),
  primary key (shop_id, event_id)
);

alter table public.shop_sale_items enable row level security;
revoke all on table public.shop_sale_items from anon, authenticated;

-- The event's list for the caller's shop; '[]' when there is none.
create function public.shopper_get_sale_items(p_event_id text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select s.items from public.shop_sale_items s
    where s.shop_id = public.shopper_my_shop_id() and s.event_id = p_event_id
  ), '[]'::jsonb);
$$;

-- Replaces the event's list for the caller's shop (the app sends the
-- already-merged list).
create function public.shopper_save_sale_items(p_event_id text, p_items jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shop uuid := public.shopper_my_shop_id();
begin
  if v_shop is null then
    raise exception 'no_shop';
  end if;
  if p_event_id is null or char_length(p_event_id) not between 1 and 80 then
    raise exception 'invalid_event';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 1000 then
    raise exception 'invalid_items';
  end if;
  insert into public.shop_sale_items (shop_id, event_id, items, updated_at)
  values (v_shop, p_event_id, p_items, now())
  on conflict (shop_id, event_id)
  do update set items = excluded.items, updated_at = now();
end;
$$;

revoke execute on function public.shopper_get_sale_items(text) from public, anon;
revoke execute on function public.shopper_save_sale_items(text, jsonb) from public, anon;
grant execute on function public.shopper_get_sale_items(text) to authenticated;
grant execute on function public.shopper_save_sale_items(text, jsonb) to authenticated;

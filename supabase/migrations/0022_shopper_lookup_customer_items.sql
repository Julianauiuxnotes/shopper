-- Order form, "Ini pesananmu?" confirmation (2026-12-03, branch
-- prototype/sale-items). Run after 0021.
--
-- Same lookup as 0021, but besides the masked name and address it also
-- returns WHAT the number ordered at this event, so the customer can
-- recognise their own order before continuing: product name and quantity
-- only, added up per product. No prices, no order dates, still nothing
-- unmasked about the person.

create or replace function public.shopper_lookup_customer(p_catalog_id text, p_whatsapp text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_shop uuid;
  v_event text;
  v_form text;
  v_inbox text;
  v_kode text;
  v_local text := regexp_replace(coalesce(p_whatsapp, ''), '\D', '', 'g');
  v_nama text;
  v_alamat text;
  v_list jsonb;
  v_items int := 0;
begin
  if p_catalog_id is null or p_catalog_id !~ '^[A-Za-z0-9]{10}$' then
    return null;
  end if;
  v_local := regexp_replace(v_local, '^(62|0)+', '');
  if char_length(v_local) not between 8 and 13 then
    return null;
  end if;

  select c.shop_id, c.event_id, c.form into v_shop, v_event, v_form
  from public.shop_sale_catalogs c where c.id = p_catalog_id;
  if v_shop is null then
    return null;
  end if;
  v_inbox := split_part(v_form, '.', 9);
  select e.data ->> 'kodeEvent' into v_kode
  from public.shop_events e where e.shop_id = v_shop and e.id = v_event;

  select o.data ->> 'nama', o.data ->> 'alamat' into v_nama, v_alamat
  from public.shop_orders o
  where o.shop_id = v_shop and o.event_id = v_event
    and coalesce((o.data ->> 'deleted')::boolean, false) = false
    and regexp_replace(coalesce(o.data ->> 'whatsapp', ''), '\D', '', 'g') = '62' || v_local
    and coalesce(o.data ->> 'nama', '') <> ''
  order by o.data ->> 'dibuat' desc nulls last, o.server_updated_at desc
  limit 1;

  if v_nama is null and v_kode is not null then
    select s.payload ->> 'nama', s.payload ->> 'alamat' into v_nama, v_alamat
    from public.shopper_order_submissions s
    where s.inbox_id = v_inbox and s.kode_event = v_kode
      and regexp_replace(coalesce(s.payload ->> 'whatsapp', ''), '\D', '', 'g')
        in (v_local, '62' || v_local)
      and coalesce(s.payload ->> 'nama', '') <> ''
    order by s.created_at desc
    limit 1;
  end if;

  if v_nama is null then
    return null;
  end if;

  -- Their items at this event, in the jastiper's app or not collected yet
  -- (collected submissions are deleted, so nothing is counted twice).
  with item as (
    select i ->> 'namaProduk' as nama,
           greatest(coalesce((i ->> 'jumlah')::numeric, 1), 0) as jumlah,
           o.data ->> 'dibuat' as at
    from public.shop_orders o,
         jsonb_array_elements(coalesce(o.data -> 'items', '[]'::jsonb)) i
    where o.shop_id = v_shop and o.event_id = v_event
      and coalesce((o.data ->> 'deleted')::boolean, false) = false
      and regexp_replace(coalesce(o.data ->> 'whatsapp', ''), '\D', '', 'g') = '62' || v_local
    union all
    select i ->> 'namaProduk', greatest(coalesce((i ->> 'jumlah')::numeric, 1), 0),
           s.created_at::text
    from public.shopper_order_submissions s,
         jsonb_array_elements(coalesce(s.payload -> 'items', '[]'::jsonb)) i
    where v_kode is not null and s.inbox_id = v_inbox and s.kode_event = v_kode
      and regexp_replace(coalesce(s.payload ->> 'whatsapp', ''), '\D', '', 'g')
        in (v_local, '62' || v_local)
  ),
  per_product as (
    select left(nama, 120) as nama, sum(jumlah)::int as jumlah, min(at) as first_at
    from item
    where coalesce(nama, '') <> ''
    group by left(nama, 120)
  )
  select coalesce(jsonb_agg(jsonb_build_object('nama', nama, 'jumlah', jumlah)
           order by first_at nulls last, nama), '[]'::jsonb),
         coalesce(sum(jumlah), 0)
  into v_list, v_items
  from (select * from per_product order by first_at nulls last, nama limit 50) p;

  return jsonb_build_object(
    'nama', public.shopper_mask_name(v_nama),
    'alamat', public.shopper_mask_address(v_alamat),
    'items', v_items,
    'list', v_list
  );
end;
$$;

revoke execute on function public.shopper_lookup_customer(text, text) from public;
grant execute on function public.shopper_lookup_customer(text, text) to anon, authenticated;

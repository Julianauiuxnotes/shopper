-- Order form, step 1 "Ikuti 2 langkah mudah untuk pesan" (2026-12-03,
-- branch prototype/sale-items). Run after 0019. Replaces 0020, which can
-- be skipped (it's dropped here if it was run).
--
-- A customer opening an item link (app.justipers.com/o#c.<id>.<kode>)
-- types their WhatsApp number first. If that number already ordered at
-- this event, the form greets them and offers to reuse their details, so
-- they don't type them again. The jastiper's app then takes the full name
-- and address from their earlier order (components/incoming-orders-sync.tsx).
--
-- What comes back is MASKED: "S***a", "Jl. Ke*** No. **, Jakarta Selatan",
-- and a number of items. Never the full name, address or the items
-- themselves: the form is public and group members see each other's
-- numbers, so full details would let anyone look up a customer's home
-- address. Per event only; another event finds nothing.

drop function if exists public.shopper_number_has_order(text, text);

-- "Siska Putri" → "S***a P***i"
create function public.shopper_mask_name(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select string_agg(
    case when char_length(w) <= 2 then left(w, 1) || '*' else left(w, 1) || '***' || right(w, 1) end,
    ' ' order by n)
  from regexp_split_to_table(trim(coalesce(p, '')), '\s+') with ordinality as t (w, n)
  where w <> '';
$$;

-- "Jl. Kemang Raya No. 12, Jakarta Selatan" → "Jl. Ke*** Ra*** No. **, Jakarta Selatan"
-- The last comma-separated part (usually the city) stays readable, digits
-- excepted; every longer word before it keeps only its first two letters.
create function public.shopper_mask_address(p text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_parts text[] := regexp_split_to_array(trim(coalesce(p, '')), '\s*,\s*');
  v_n int := coalesce(array_length(v_parts, 1), 0);
  v_head text;
  v_tail text;
  v_masked text;
begin
  if v_n = 0 or trim(coalesce(p, '')) = '' then
    return '';
  end if;
  if v_n >= 2 then
    v_head := array_to_string(v_parts[1:v_n - 1], ', ');
    v_tail := regexp_replace(v_parts[v_n], '\d', '*', 'g');
  else
    v_head := v_parts[1];
  end if;
  select string_agg(
    case
      when w ~ '\d' then regexp_replace(w, '\d', '*', 'g')
      when char_length(w) <= 3 then w
      else left(w, 2) || '***'
    end,
    ' ' order by n)
  into v_masked
  from regexp_split_to_table(v_head, '\s+') with ordinality as t (w, n)
  where w <> '';
  return coalesce(v_masked, '') || coalesce(', ' || v_tail, '');
end;
$$;

-- Null when the number has no order at the item link's event.
create function public.shopper_lookup_customer(p_catalog_id text, p_whatsapp text)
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
  -- The jastiper's inbox (8th field of the encoded form) and event code,
  -- for orders not collected by the jastiper's app yet.
  v_inbox := split_part(v_form, '.', 9);
  select e.data ->> 'kodeEvent' into v_kode
  from public.shop_events e where e.shop_id = v_shop and e.id = v_event;

  -- Name and address from the latest order that has them.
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

  -- How many items they have at this event, collected or not.
  select coalesce(sum(jsonb_array_length(coalesce(o.data -> 'items', '[]'::jsonb))), 0)
  into v_items
  from public.shop_orders o
  where o.shop_id = v_shop and o.event_id = v_event
    and coalesce((o.data ->> 'deleted')::boolean, false) = false
    and regexp_replace(coalesce(o.data ->> 'whatsapp', ''), '\D', '', 'g') = '62' || v_local;
  if v_kode is not null then
    v_items := v_items + coalesce((
      select sum(jsonb_array_length(coalesce(s.payload -> 'items', '[]'::jsonb)))
      from public.shopper_order_submissions s
      where s.inbox_id = v_inbox and s.kode_event = v_kode
        and regexp_replace(coalesce(s.payload ->> 'whatsapp', ''), '\D', '', 'g')
          in (v_local, '62' || v_local)
    ), 0);
  end if;

  return jsonb_build_object(
    'nama', public.shopper_mask_name(v_nama),
    'alamat', public.shopper_mask_address(v_alamat),
    'items', v_items
  );
end;
$$;

revoke execute on function public.shopper_mask_name(text) from public;
revoke execute on function public.shopper_mask_address(text) from public;
revoke execute on function public.shopper_lookup_customer(text, text) from public;
grant execute on function public.shopper_lookup_customer(text, text) to anon, authenticated;

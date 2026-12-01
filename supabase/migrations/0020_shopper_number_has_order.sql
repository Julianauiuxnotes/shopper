-- Order form hint (2026-12-02, branch prototype/sale-items). Run after 0019.
--
-- When a customer types their WhatsApp number on an item link's order form
-- (app.justipers.com/o#c.<id>.<kode>), the form tells them if that number
-- already has an order at this event that isn't paid in full, since the
-- jastiper's app adds new items to it (components/incoming-orders-sync.tsx).
--
-- The answer is only yes or no. No name, address or items ever leave the
-- server: the form is public, so anything more would let anyone look up
-- other customers' details by typing their numbers.
--
-- Checks the event's synced orders (shop_orders) and orders still waiting
-- in the jastiper's inbox (shopper_order_submissions), not yet collected.

create function public.shopper_number_has_order(p_catalog_id text, p_whatsapp text)
returns boolean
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
  -- Local digits as the form sends them (no +62); compared as 62xxxx.
  v_local text := regexp_replace(coalesce(p_whatsapp, ''), '\D', '', 'g');
begin
  if p_catalog_id is null or p_catalog_id !~ '^[A-Za-z0-9]{10}$' then
    return false;
  end if;
  v_local := regexp_replace(v_local, '^(62|0)+', '');
  if char_length(v_local) not between 8 and 13 then
    return false;
  end if;

  select c.shop_id, c.event_id, c.form into v_shop, v_event, v_form
  from public.shop_sale_catalogs c where c.id = p_catalog_id;
  if v_shop is null then
    return false;
  end if;

  if exists (
    select 1 from public.shop_orders o
    where o.shop_id = v_shop and o.event_id = v_event
      and coalesce((o.data ->> 'deleted')::boolean, false) = false
      and coalesce(o.data ->> 'statusPembayaran', '') <> 'lunas'
      and regexp_replace(coalesce(o.data ->> 'whatsapp', ''), '\D', '', 'g') = '62' || v_local
  ) then
    return true;
  end if;

  -- Not collected by the jastiper's app yet: the form's inbox (8th field
  -- of the encoded form, "1.<f1>.….<f8>") and the event's code.
  v_inbox := split_part(v_form, '.', 9);
  select e.data ->> 'kodeEvent' into v_kode
  from public.shop_events e where e.shop_id = v_shop and e.id = v_event;
  return exists (
    select 1 from public.shopper_order_submissions s
    where s.inbox_id = v_inbox
      and v_kode is not null and s.kode_event = v_kode
      and regexp_replace(coalesce(s.payload ->> 'whatsapp', ''), '\D', '', 'g')
        in (v_local, '62' || v_local)
  );
end;
$$;

revoke execute on function public.shopper_number_has_order(text, text) from public;
grant execute on function public.shopper_number_has_order(text, text) to anon, authenticated;

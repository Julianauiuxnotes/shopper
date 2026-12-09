-- "Lanjut dengan Google" (2026-12-04, branch prototype/sale-items). Run
-- after 0023.
--
-- A brand-new Google account has no shop yet. If a shop invited its email,
-- it joins that shop at once (shopper_bootstrap); otherwise the app first
-- asks for the shop name and country. This tells the app which: the name
-- of the shop that invited the caller's email, or null.

create function public.shopper_my_invite()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select s.name
  from public.shop_invites i
  join public.shops s on s.id = i.shop_id
  where i.email = lower(coalesce(auth.jwt() ->> 'email', ''))
    and auth.uid() is not null
  limit 1;
$$;

revoke execute on function public.shopper_my_invite() from public, anon;
grant execute on function public.shopper_my_invite() to authenticated;

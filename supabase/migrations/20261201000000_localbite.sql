create extension if not exists postgis;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  phone text,
  role text not null default 'customer' check (role in ('customer', 'merchant', 'admin')),
  created_at timestamptz not null default now()
);

create table if not exists public.restaurants (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id),
  name text not null,
  category text not null,
  address text not null,
  lat double precision not null,
  lng double precision not null,
  location geography(point, 4326) generated always as (st_setsrid(st_makepoint(lng, lat), 4326)::geography) stored,
  is_open boolean not null default true,
  prep_time_mins integer not null default 20 check (prep_time_mins between 1 and 240),
  created_at timestamptz not null default now(),
  constraint restaurants_lat_valid check (lat between -90 and 90),
  constraint restaurants_lng_valid check (lng between -180 and 180)
);
create index if not exists restaurants_location_gix on public.restaurants using gist (location);

create table if not exists public.menu_items (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  name text not null,
  description text,
  price numeric(10,2) not null check (price >= 0),
  is_available boolean not null default true,
  modifiers jsonb not null default '[]'::jsonb check (jsonb_typeof(modifiers) = 'array')
);

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.profiles(id),
  restaurant_id uuid not null references public.restaurants(id),
  items jsonb not null check (jsonb_typeof(items) = 'array'),
  total_amount numeric(10,2) not null check (total_amount > 0),
  delivery_address text not null,
  status text not null default 'UNPAID' check (status in ('UNPAID', 'PENDING', 'ACCEPTED', 'PREPARING', 'READY', 'DELIVERED', 'CANCELLED')),
  payment_reference text,
  courier_tracking_url text,
  created_at timestamptz not null default now()
);
create index if not exists orders_customer_created_idx on public.orders(customer_id, created_at desc);
create index if not exists orders_restaurant_status_idx on public.orders(restaurant_id, status, created_at);

-- New accounts are always customers. Role promotion is an explicit trusted admin action.
create or replace function public.create_customer_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, role)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', split_part(coalesce(new.email, ''), '@', 1)), 'customer')
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_localbite on auth.users;
create trigger on_auth_user_created_localbite
after insert on auth.users
for each row execute function public.create_customer_profile();

alter table public.profiles enable row level security;
alter table public.restaurants enable row level security;
alter table public.menu_items enable row level security;
alter table public.orders enable row level security;

-- Profiles are private to their owner. Role changes are never exposed to client-side users.
drop policy if exists "Users read own profile" on public.profiles;
create policy "Users read own profile" on public.profiles for select to authenticated using (id = (select auth.uid()));

drop policy if exists "Public can view restaurants" on public.restaurants;
create policy "Public can view restaurants" on public.restaurants for select to anon, authenticated using (true);
drop policy if exists "Merchants create own restaurants" on public.restaurants;
create policy "Merchants create own restaurants" on public.restaurants for insert to authenticated with check (
  owner_id = (select auth.uid()) and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role in ('merchant', 'admin'))
);
drop policy if exists "Owners update own restaurant" on public.restaurants;
create policy "Owners update own restaurant" on public.restaurants for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists "Owners delete own restaurant" on public.restaurants;
create policy "Owners delete own restaurant" on public.restaurants for delete to authenticated using (owner_id = (select auth.uid()));

drop policy if exists "Public can view menus" on public.menu_items;
create policy "Public can view menus" on public.menu_items for select to anon, authenticated using (true);
drop policy if exists "Owners manage own menu" on public.menu_items;
create policy "Owners manage own menu" on public.menu_items for all to authenticated using (
  exists (select 1 from public.restaurants r where r.id = restaurant_id and r.owner_id = (select auth.uid()))
) with check (
  exists (select 1 from public.restaurants r where r.id = restaurant_id and r.owner_id = (select auth.uid()))
);

drop policy if exists "Customers and restaurant owners view orders" on public.orders;
create policy "Customers and restaurant owners view orders" on public.orders for select to authenticated using (
  customer_id = (select auth.uid()) or exists (select 1 from public.restaurants r where r.id = restaurant_id and r.owner_id = (select auth.uid()))
);
drop policy if exists "Customers create unpaid orders" on public.orders;
create policy "Customers create unpaid orders" on public.orders for insert to authenticated with check (
  customer_id = (select auth.uid()) and status = 'UNPAID' and payment_reference is null and courier_tracking_url is null
);
-- Client roles cannot update orders directly. Payment state changes use the server-only webhook;
-- merchant state changes go through the checked RPC below.
revoke update on public.orders from anon, authenticated;

create or replace function public.advance_order_status(target_order_id uuid, next_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_status text;
  merchant_owns_order boolean;
begin
  select o.status, exists (
    select 1 from public.restaurants r where r.id = o.restaurant_id and r.owner_id = auth.uid()
  ) into current_status, merchant_owns_order
  from public.orders o where o.id = target_order_id for update;

  if current_status is null or not coalesce(merchant_owns_order, false) then
    raise exception 'Not authorized to update this order';
  end if;
  if not (
    (current_status = 'PENDING' and next_status in ('ACCEPTED', 'CANCELLED')) or
    (current_status = 'ACCEPTED' and next_status in ('PREPARING', 'CANCELLED')) or
    (current_status = 'PREPARING' and next_status = 'READY') or
    (current_status = 'READY' and next_status = 'DELIVERED')
  ) then
    raise exception 'Invalid order status transition';
  end if;
  update public.orders set status = next_status where id = target_order_id;
end;
$$;
revoke all on function public.advance_order_status(uuid, text) from public, anon;
grant execute on function public.advance_order_status(uuid, text) to authenticated;

-- Allow backend service-role webhook to update payment fields; service_role bypasses RLS.
grant usage on schema public to anon, authenticated;
grant select on public.restaurants, public.menu_items to anon, authenticated;
grant select on public.profiles, public.orders to authenticated;
grant insert on public.orders to authenticated;
grant insert, update, delete on public.menu_items to authenticated;
grant insert, update, delete on public.restaurants to authenticated;

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'orders') then
    execute 'alter publication supabase_realtime add table public.orders';
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'menu_items') then
    execute 'alter publication supabase_realtime add table public.menu_items';
  end if;
end;
$$;

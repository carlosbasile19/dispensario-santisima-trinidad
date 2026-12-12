-- Presupuesto de laboratorio: what each exam and each profile costs, and the
-- clinic's promotions, so the front desk can tell a patient what their exams
-- will cost before taking the sample.
--
-- · lab_prices: the price list. One row per exam ('test') or profile
--   ('panel') of the catalog that has a price, keyed by its catalog key
--   (src/lib/lab/catalog.ts). An item without a row has no price yet. The
--   app checks the keys against the catalog; the database only their shape.
--   Written only through set_lab_prices(), which saves a whole edit at once.
-- · lab_promotions: a saved group of exams and profiles ("Chequeo
--   anual"), with a price of its own or, without one, charged at the sum of
--   its items. It can end on a day and be switched off.
-- · Every member of the clinic reads both (everyone may prepare a quote);
--   only administrators (can_manage_accounting) change them. Like the rest
--   of the laboratory, both belong to the 'lab' feature.
-- · Prices are in dollars. The quote converts to bolívares at the day's BCV
--   rate on the screen; nothing here stores a bolívar amount.

-- Items of a promotion: [{"kind": "panel", "item": "perfil_rutina"}, …] ---------------

create or replace function public.lab_items_valid(items jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(items) = 'array'
    and jsonb_array_length(items) between 1 and 60
    and not exists (
      select 1
      from jsonb_array_elements(items) as e
      where jsonb_typeof(e) <> 'object'
        or coalesce(e ->> 'kind', '') not in ('test', 'panel')
        or coalesce(e ->> 'item', '') !~ '^[a-z0-9_]{1,60}$'
    );
$$;

-- The price list ---------------------------------------------------------------------

create table public.lab_prices (
  clinic_id   uuid not null default public.current_clinic_id() references public.clinics (id) on delete restrict,
  kind        text not null check (kind in ('test', 'panel')),
  item        text not null check (item ~ '^[a-z0-9_]{1,60}$'),
  price_usd   numeric(10, 2) not null check (price_usd >= 0 and price_usd < 100000),
  updated_by  uuid default auth.uid() references public.profiles (id) on delete set null,
  updated_at  timestamptz not null default now(),
  primary key (clinic_id, kind, item)
);

comment on table public.lab_prices is
  'Presupuesto: the dollar price of each lab exam (test) and profile (panel) of the catalog, per clinic. Written through set_lab_prices().';

create index lab_prices_updated_by_idx on public.lab_prices (updated_by);

alter table public.lab_prices enable row level security;

create policy "lab_prices_select_members" on public.lab_prices
  for select to authenticated
  using ((select public.is_member()));

create policy tenant_isolation on public.lab_prices as restrictive for all to authenticated
  using (clinic_id = (select public.current_clinic_id()) and (select public.clinic_feature_on('lab')))
  with check (clinic_id = (select public.current_clinic_id()) and (select public.clinic_feature_on('lab')));

revoke all on public.lab_prices from anon, authenticated;
grant select on public.lab_prices to authenticated;

-- Saves an edit of the price list: each change is {kind, item, price_usd};
-- a null price takes the item's price away. All or nothing.
create or replace function public.set_lab_prices(changes jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  clinic uuid := (select public.current_clinic_id());
  changed integer;
begin
  if clinic is null or not (select public.can_manage_accounting()) or not (select public.clinic_feature_on('lab')) then
    raise exception 'Only administrators set the lab prices' using errcode = '42501';
  end if;
  if jsonb_typeof(changes) is distinct from 'array' then
    raise exception 'Invalid price list' using errcode = '22023', hint = 'invalid_prices';
  end if;
  if jsonb_array_length(changes) > 2000 or exists (
    select 1
    from jsonb_array_elements(changes) as e
    where jsonb_typeof(e) <> 'object'
      or coalesce(e ->> 'kind', '') not in ('test', 'panel')
      or coalesce(e ->> 'item', '') !~ '^[a-z0-9_]{1,60}$'
      or coalesce(jsonb_typeof(e -> 'price_usd'), 'null') not in ('number', 'null')
      -- case: the cast runs only on numbers.
      or case
        when jsonb_typeof(e -> 'price_usd') = 'number'
          then (e ->> 'price_usd')::numeric not between 0 and 99999.99
            or (e ->> 'price_usd')::numeric <> round((e ->> 'price_usd')::numeric, 2)
        else false
      end
  ) then
    raise exception 'Invalid price list' using errcode = '22023', hint = 'invalid_prices';
  end if;

  with given as (
    select e.value ->> 'kind' as kind, e.value ->> 'item' as item, (e.value ->> 'price_usd')::numeric as price_usd, e.n
    from jsonb_array_elements(changes) with ordinality as e(value, n)
  ),
  -- The last change of an item wins.
  latest as (
    select distinct on (kind, item) kind, item, price_usd from given order by kind, item, n desc
  ),
  removed as (
    delete from public.lab_prices p
    using latest c
    where c.price_usd is null and p.clinic_id = clinic and p.kind = c.kind and p.item = c.item
    returning 1
  ),
  saved as (
    insert into public.lab_prices as p (clinic_id, kind, item, price_usd, updated_by, updated_at)
    select clinic, c.kind, c.item, c.price_usd, (select auth.uid()), now()
    from latest c
    where c.price_usd is not null
    on conflict (clinic_id, kind, item) do update
      set price_usd = excluded.price_usd, updated_by = excluded.updated_by, updated_at = excluded.updated_at
      where p.price_usd is distinct from excluded.price_usd
    returning 1
  )
  select (select count(*) from removed) + (select count(*) from saved) into changed;

  return changed;
end;
$$;

revoke execute on function public.set_lab_prices(jsonb) from public, anon;
grant execute on function public.set_lab_prices(jsonb) to authenticated;

-- Promotions -------------------------------------------------------------------------

create table public.lab_promotions (
  id           uuid primary key default gen_random_uuid(),
  clinic_id    uuid not null default public.current_clinic_id() references public.clinics (id) on delete restrict,
  name         text not null check (char_length(btrim(name)) between 2 and 80),
  description  text check (char_length(description) <= 200),
  items        jsonb not null check (public.lab_items_valid(items)),
  -- Its own price; null charges the sum of its items at the price list.
  price_usd    numeric(10, 2) check (price_usd >= 0 and price_usd < 100000),
  -- The last day it is offered; null while it has no end.
  ends_on      date,
  active       boolean not null default true,
  created_by   uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

comment on table public.lab_promotions is
  'Presupuesto: saved groups of lab exams and profiles, with a price of their own (a promotion) or at the sum of their items.';

create unique index lab_promotions_name_key on public.lab_promotions (clinic_id, lower(btrim(name)));
create index lab_promotions_created_by_idx on public.lab_promotions (created_by);

create trigger lab_promotions_touch_updated_at
  before update on public.lab_promotions
  for each row execute function public.touch_updated_at();

alter table public.lab_promotions enable row level security;

create policy "lab_promotions_select_members" on public.lab_promotions
  for select to authenticated
  using ((select public.is_member()));

create policy "lab_promotions_insert_admins" on public.lab_promotions
  for insert to authenticated
  with check ((select public.can_manage_accounting()));

create policy "lab_promotions_update_admins" on public.lab_promotions
  for update to authenticated
  using ((select public.can_manage_accounting()))
  with check ((select public.can_manage_accounting()));

create policy "lab_promotions_delete_admins" on public.lab_promotions
  for delete to authenticated
  using ((select public.can_manage_accounting()));

create policy tenant_isolation on public.lab_promotions as restrictive for all to authenticated
  using (clinic_id = (select public.current_clinic_id()) and (select public.clinic_feature_on('lab')))
  with check (clinic_id = (select public.current_clinic_id()) and (select public.clinic_feature_on('lab')));

revoke all on public.lab_promotions from anon, authenticated;
grant select, delete on public.lab_promotions to authenticated;
grant insert (name, description, items, price_usd, ends_on, active) on public.lab_promotions to authenticated;
grant update (name, description, items, price_usd, ends_on, active) on public.lab_promotions to authenticated;

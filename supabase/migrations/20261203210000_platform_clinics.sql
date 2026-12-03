-- Platform layer: several clinics on one database.
--
-- Until now the platform was one clinic. This migration puts a layer above
-- it:
--
-- · clinics: the main clinic and its partner clinics. Each has its own
--   members, patients, agenda, prices, rates, lab, leads and WhatsApp number,
--   and a list of the features it uses (clinics.features). A feature that is
--   off is hidden in the app and its tables answer nothing for that clinic.
-- · platform_admins: the few people who run the platform. They create
--   clinics, switch features, and can work inside any clinic as its
--   administrator (platform_admins.active_clinic_id says which one).
-- · profiles.clinic_id: the clinic a member belongs to. One clinic each.
--
-- Isolation. Every table of clinic data gets clinic_id and one extra policy,
-- "tenant_isolation", which is RESTRICTIVE: it is ANDed with the policies
-- that already decide what each role sees, so nothing a role could do before
-- is widened, and nothing reaches another clinic's rows. clinic_id is never
-- written by members: it defaults to the caller's clinic, and rows that hang
-- from another row (a visit's services, a report's deliveries…) copy it from
-- their parent in a trigger. Functions that run above RLS (security definer,
-- or called by the Next.js server with the service role) are restated below
-- with the clinic made explicit.

-- Clinics ----------------------------------------------------------------------

create table public.clinics (
  id          uuid primary key default gen_random_uuid(),
  -- Short name for links: /agendar?clinica=<slug>.
  slug        text not null unique constraint clinics_slug_format
              check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) between 3 and 40),
  -- As shown in the app: "Santísima Trinidad".
  name        text not null constraint clinics_name_length check (char_length(btrim(name)) between 2 and 80),
  legal_name  text constraint clinics_legal_name_length check (char_length(legal_name) <= 160),
  rif         text constraint clinics_rif_length check (char_length(rif) <= 20),
  -- What the clinic does, in a few words: "Cirugía plástica".
  specialty   text constraint clinics_specialty_length check (char_length(specialty) <= 80),
  phone       text constraint clinics_phone_length check (char_length(phone) <= 40),
  address     text constraint clinics_address_length check (char_length(address) <= 200),
  -- The clinic the platform started with. Public pages without a clinic in
  -- their link belong to it.
  is_primary  boolean not null default false,
  -- A suspended clinic keeps its data; its members cannot get in.
  status      text not null default 'active' constraint clinics_status check (status in ('active', 'suspended')),
  -- Mirrors FEATURES in src/lib/crm/features.ts.
  features    text[] not null default '{}' constraint clinics_features_known
              check (features <@ array['booking', 'lab', 'lab_dictation', 'accounting', 'leads', 'campaigns', 'whatsapp']),
  created_by  uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint clinics_primary_is_active check (not is_primary or status = 'active')
);

comment on table public.clinics is
  'The main clinic and its partner clinics. Every row of clinic data carries the clinic_id of one of them.';

create unique index clinics_one_primary on public.clinics (is_primary) where is_primary;
create index clinics_created_by_idx on public.clinics (created_by);

create trigger clinics_touch_updated_at
  before update on public.clinics
  for each row execute function public.touch_updated_at();

insert into public.clinics (slug, name, legal_name, rif, specialty, phone, address, is_primary, features, created_by)
values (
  'santisima-trinidad',
  'Santísima Trinidad',
  'Centro Médico Integral Santísima Trinidad',
  'J-50550994-2',
  'Medicina, odontología y bioanálisis',
  '0412-8261258',
  'Calle Brasil #36, Urb. Vista Hermosa, Ciudad Bolívar',
  true,
  array['booking', 'lab', 'lab_dictation', 'accounting', 'leads', 'campaigns', 'whatsapp'],
  null
);

-- Members and platform administrators --------------------------------------------

alter table public.profiles
  add column clinic_id uuid references public.clinics (id) on delete restrict;

comment on column public.profiles.clinic_id is
  'The clinic the member belongs to. Null: no clinic yet (or a platform administrator without a clinic of their own).';

-- Everyone who had an account belongs to the clinic the platform started with.
update public.profiles set clinic_id = (select id from public.clinics where is_primary);

alter table public.profiles
  add constraint profiles_role_needs_clinic check (role is null or clinic_id is not null);

create index profiles_clinic_idx on public.profiles (clinic_id);

create table public.platform_admins (
  user_id           uuid primary key references public.profiles (id) on delete cascade,
  -- The clinic they are working in right now. Null: their own clinic.
  active_clinic_id  uuid references public.clinics (id) on delete set null,
  created_by        uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at        timestamptz not null default now()
);

comment on table public.platform_admins is
  'The people who run the platform: they create clinics, switch features and can work inside any clinic as its administrator.';

create index platform_admins_active_clinic_idx on public.platform_admins (active_clinic_id);
create index platform_admins_created_by_idx on public.platform_admins (created_by);

-- The first platform administrator. More are added in Plataforma → Equipo.
insert into public.platform_admins (user_id, created_by)
select id, null from public.profiles where lower(email) = 'carlos@cmisantisimatrinidad.com'
on conflict do nothing;

create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.platform_admins where user_id = (select auth.uid()));
$$;

-- The clinic the signed-in member is working in: a platform administrator's
-- active clinic, otherwise the member's own. Null when the clinic is
-- suspended (platform administrators still get in) or there is none.
-- Security definer so the policies can call it without recursing.
create or replace function public.current_clinic_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id
  from public.profiles p
  left join public.platform_admins pa on pa.user_id = p.id
  join public.clinics c on c.id = coalesce(pa.active_clinic_id, p.clinic_id)
  where p.id = (select auth.uid())
    and (c.status = 'active' or pa.user_id is not null);
$$;

-- The signed-in member's role in the clinic they are working in. A platform
-- administrator is an administrator of whichever clinic that is. Null
-- without a clinic, so every permission helper answers no.
create or replace function public.current_app_role()
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select case when pa.user_id is not null then 'admin'::public.app_role else p.role end
  from public.profiles p
  left join public.platform_admins pa on pa.user_id = p.id
  join public.clinics c on c.id = coalesce(pa.active_clinic_id, p.clinic_id)
  where p.id = (select auth.uid())
    and (c.status = 'active' or pa.user_id is not null);
$$;

-- Whether the clinic the member is working in uses a feature.
create or replace function public.clinic_feature_on(feature text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select feature = any (c.features) from public.clinics c where c.id = (select public.current_clinic_id())),
    false
  );
$$;

revoke execute on function public.is_platform_admin() from public, anon;
revoke execute on function public.current_clinic_id() from public, anon;
revoke execute on function public.clinic_feature_on(text) from public, anon;
grant execute on function public.is_platform_admin() to authenticated;
grant execute on function public.current_clinic_id() to authenticated;
grant execute on function public.clinic_feature_on(text) to authenticated;

-- Administrators see the members of their own clinic; platform administrators
-- see every account.
drop policy if exists "profiles_select_admin" on public.profiles;
create policy "profiles_select_admin" on public.profiles
  for select to authenticated
  using (
    ((select public.current_app_role()) = 'admin' and clinic_id = (select public.current_clinic_id()))
    or (select public.is_platform_admin())
  );

-- A clinic's administrator assigns profiles to the members of that clinic.
-- Platform administrators are not touched from inside a clinic.
create or replace function public.set_member_role(member_id uuid, new_role public.app_role)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select public.current_app_role()) is distinct from 'admin' then
    raise exception 'Only administrators can assign roles' using errcode = '42501';
  end if;
  if member_id = (select auth.uid()) then
    raise exception 'Administrators cannot change their own role' using errcode = '42501';
  end if;
  if exists (select 1 from public.platform_admins where user_id = member_id) and not (select public.is_platform_admin()) then
    raise exception 'Platform administrators are managed in the platform' using errcode = '42501';
  end if;
  update public.profiles
  set role = new_role
  where id = member_id and clinic_id = (select public.current_clinic_id());
  if not found then
    raise exception 'The member is not in this clinic' using errcode = 'P0002';
  end if;
end;
$$;

-- clinic_id on every table of clinic data ---------------------------------------------

-- The rows there are belong to the clinic the platform started with. A
-- constant default fills them without firing the tables' triggers; from here
-- on the default is the caller's clinic.
do $$
declare
  first_clinic constant uuid := (select id from public.clinics where is_primary);
  t text;
begin
  foreach t in array array[
    'services', 'patients', 'appointments', 'appointment_items', 'exchange_rates', 'payments',
    'calendars', 'calendar_services', 'calendar_hours', 'calendar_overrides',
    'whatsapp_settings', 'whatsapp_templates', 'whatsapp_messages', 'whatsapp_doctor_phones', 'whatsapp_doctor_alerts',
    'lab_settings', 'lab_reports', 'lab_report_versions', 'lab_report_deliveries',
    'suppliers', 'expenses', 'ad_campaigns', 'ad_spend', 'leads', 'lead_activities', 'lead_messages'
  ] loop
    execute format(
      'alter table public.%I add column clinic_id uuid not null default %L references public.clinics (id) on delete restrict',
      t, first_clinic
    );
    execute format('alter table public.%I alter column clinic_id set default public.current_clinic_id()', t);
    execute format('create index %I on public.%I (clinic_id)', t || '_clinic_idx', t);
  end loop;
end;
$$;

-- What was one per platform is now one per clinic ---------------------------------------

-- The BCV rate of a day, per clinic: a clinic that corrects its rate by hand
-- does not move another clinic's payments.
alter table public.payments drop constraint payments_paid_on_fkey;
alter table public.expenses drop constraint expenses_spent_on_fkey;
alter table public.exchange_rates drop constraint exchange_rates_pkey;
alter table public.exchange_rates add primary key (clinic_id, rate_date);
alter table public.payments
  add constraint payments_paid_on_fkey foreign key (clinic_id, paid_on) references public.exchange_rates (clinic_id, rate_date);
alter table public.expenses
  add constraint expenses_spent_on_fkey foreign key (clinic_id, spent_on) references public.exchange_rates (clinic_id, rate_date);
create index payments_clinic_paid_on_idx on public.payments (clinic_id, paid_on);
create index expenses_clinic_spent_on_idx on public.expenses (clinic_id, spent_on);

-- One WhatsApp connection and one signing bioanalyst per clinic.
alter table public.whatsapp_settings
  drop constraint whatsapp_settings_pkey,
  drop constraint whatsapp_settings_single_row,
  drop column id,
  add primary key (clinic_id);
drop index public.whatsapp_settings_clinic_idx;
-- A Zernio account is one clinic's number.
create unique index whatsapp_settings_account_key on public.whatsapp_settings (zernio_account_id)
  where zernio_account_id is not null;

alter table public.lab_settings
  drop constraint lab_settings_pkey,
  drop constraint lab_settings_single_row,
  drop column id,
  add primary key (clinic_id);
drop index public.lab_settings_clinic_idx;

comment on table public.lab_settings is
  'One row per clinic: the bioanalyst whose name and registrations sign its validated lab reports.';

-- A new clinic has no signer until its administrator writes one.
create policy "lab_settings_insert_admins" on public.lab_settings
  for insert to authenticated
  with check ((select public.current_app_role()) = 'admin');
grant insert (signer_name, signer_title, signer_id_number, signer_registry, signer_college) on public.lab_settings to authenticated;

alter table public.whatsapp_templates
  drop constraint whatsapp_templates_pkey,
  add primary key (clinic_id, name, language);

-- Names and documents are unique within a clinic.
drop index public.services_area_name_key;
create unique index services_area_name_key on public.services (clinic_id, area, lower(btrim(name)));
drop index public.patients_document_key;
create unique index patients_document_key on public.patients (clinic_id, id_type, id_number) where id_number is not null;
drop index public.suppliers_name_key;
create unique index suppliers_name_key on public.suppliers (clinic_id, lower(btrim(name)));
drop index public.leads_open_phone_key;
create unique index leads_open_phone_key on public.leads (clinic_id, phone_e164)
  where phone_e164 is not null and patient_id is null and stage <> 'lost';
-- calendars.slug and ad_campaigns.code stay unique across the platform: a
-- public link (/agendar/<slug>, /informacion?c=<code>) names its clinic by itself.

-- The "Nº de examen" counts within each clinic (lab_reports_prepare below).
alter table public.lab_reports alter column number drop identity;
alter table public.lab_reports drop constraint lab_reports_number_key;
alter table public.lab_reports add constraint lab_reports_number_key unique (clinic_id, number);

-- Lists are read a clinic at a time.
create index patients_clinic_name_idx on public.patients (clinic_id, lower(last_name), lower(first_name), id);
create index appointments_clinic_day_idx on public.appointments (clinic_id, starts_on, starts_at);
create index lab_reports_clinic_updated_idx on public.lab_reports (clinic_id, updated_at desc, id desc);
create index leads_clinic_stage_idx on public.leads (clinic_id, stage, last_activity_at desc);

-- Rows copy their clinic from the row they hang from ------------------------------------

-- before insert: clinic_id of the parent named by the arguments (parent
-- table, column that points at it). Runs before every other trigger of the
-- table (triggers fire in name order), so those can rely on new.clinic_id,
-- and before the tenant_isolation check, so a member who points a row at
-- another clinic's parent is refused.
create or replace function public.tenant_inherit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  parent uuid := (to_jsonb(new) ->> tg_argv[1])::uuid;
  parent_clinic uuid;
begin
  if parent is null then
    return new;
  end if;
  execute format('select clinic_id from public.%I where id = $1', tg_argv[0]) into parent_clinic using parent;
  if parent_clinic is null then
    raise exception 'Unknown %', tg_argv[1] using errcode = '23503';
  end if;
  new.clinic_id := parent_clinic;
  return new;
end;
$$;

-- before insert or update: the row named by a column must be of the same clinic.
create or replace function public.tenant_same_clinic()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  other uuid := (to_jsonb(new) ->> tg_argv[1])::uuid;
  same boolean;
begin
  if other is null then
    return new;
  end if;
  execute format('select exists (select 1 from public.%I where id = $1 and clinic_id = $2)', tg_argv[0])
    into same using other, new.clinic_id;
  if not same then
    raise exception 'Unknown %', tg_argv[1] using errcode = '23503';
  end if;
  return new;
end;
$$;

revoke execute on function public.tenant_inherit() from public, anon, authenticated;
revoke execute on function public.tenant_same_clinic() from public, anon, authenticated;

create trigger a_tenant_1_inherit before insert on public.appointments
  for each row execute function public.tenant_inherit('patients', 'patient_id');
create trigger a_tenant_1_inherit before insert on public.appointment_items
  for each row execute function public.tenant_inherit('appointments', 'appointment_id');
create trigger a_tenant_1_inherit before insert on public.payments
  for each row execute function public.tenant_inherit('appointments', 'appointment_id');
create trigger a_tenant_1_inherit before insert on public.calendars
  for each row execute function public.tenant_inherit('profiles', 'professional_id');
create trigger a_tenant_1_inherit before insert on public.calendar_services
  for each row execute function public.tenant_inherit('calendars', 'calendar_id');
create trigger a_tenant_1_inherit before insert on public.calendar_hours
  for each row execute function public.tenant_inherit('calendars', 'calendar_id');
create trigger a_tenant_1_inherit before insert on public.calendar_overrides
  for each row execute function public.tenant_inherit('calendars', 'calendar_id');
create trigger a_tenant_1_inherit before insert on public.whatsapp_messages
  for each row execute function public.tenant_inherit('appointments', 'appointment_id');
create trigger a_tenant_1_inherit before insert or update of professional_id on public.whatsapp_doctor_phones
  for each row execute function public.tenant_inherit('profiles', 'professional_id');
create trigger a_tenant_1_inherit before insert on public.whatsapp_doctor_alerts
  for each row execute function public.tenant_inherit('appointments', 'appointment_id');
create trigger a_tenant_1_inherit before insert on public.lab_reports
  for each row execute function public.tenant_inherit('patients', 'patient_id');
create trigger a_tenant_1_inherit before insert on public.lab_report_versions
  for each row execute function public.tenant_inherit('lab_reports', 'report_id');
create trigger a_tenant_1_inherit before insert on public.lab_report_deliveries
  for each row execute function public.tenant_inherit('lab_reports', 'report_id');
create trigger a_tenant_1_inherit before insert on public.ad_spend
  for each row execute function public.tenant_inherit('ad_campaigns', 'campaign_id');
create trigger a_tenant_1_inherit before insert on public.lead_activities
  for each row execute function public.tenant_inherit('leads', 'lead_id');
create trigger a_tenant_1_inherit before insert on public.lead_messages
  for each row execute function public.tenant_inherit('leads', 'lead_id');

create trigger a_tenant_2_service before insert or update of service_id on public.calendar_services
  for each row execute function public.tenant_same_clinic('services', 'service_id');
create trigger a_tenant_2_supplier before insert or update of supplier_id on public.expenses
  for each row execute function public.tenant_same_clinic('suppliers', 'supplier_id');
create trigger a_tenant_2_campaign before insert or update of campaign_id on public.leads
  for each row execute function public.tenant_same_clinic('ad_campaigns', 'campaign_id');

-- The isolation policy --------------------------------------------------------------------

-- Restrictive: ANDed with each table's own policies. Tables that belong to a
-- feature also answer nothing while the clinic has it switched off.
do $$
declare
  entry text[];
  gate text;
begin
  foreach entry slice 1 in array array[
    ['services', ''], ['patients', ''], ['appointments', ''], ['appointment_items', ''],
    ['exchange_rates', ''], ['payments', ''],
    ['calendars', 'booking'], ['calendar_services', 'booking'], ['calendar_hours', 'booking'], ['calendar_overrides', 'booking'],
    ['whatsapp_settings', ''], ['whatsapp_templates', 'whatsapp'], ['whatsapp_messages', 'whatsapp'],
    ['whatsapp_doctor_phones', 'whatsapp'], ['whatsapp_doctor_alerts', 'whatsapp'],
    ['lab_settings', 'lab'], ['lab_reports', 'lab'], ['lab_report_versions', 'lab'], ['lab_report_deliveries', 'lab'],
    ['suppliers', 'accounting'], ['expenses', 'accounting'],
    ['ad_campaigns', 'campaigns'], ['ad_spend', 'campaigns'],
    ['leads', 'leads'], ['lead_activities', 'leads'], ['lead_messages', 'leads']
  ] loop
    gate := case when entry[2] = '' then '' else format(' and (select public.clinic_feature_on(%L))', entry[2]) end;
    execute format(
      'create policy tenant_isolation on public.%I as restrictive for all to authenticated '
      || 'using (clinic_id = (select public.current_clinic_id())%s) '
      || 'with check (clinic_id = (select public.current_clinic_id())%s)',
      entry[1], gate, gate
    );
  end loop;
end;
$$;

-- Agenda and payments ---------------------------------------------------------------------

-- As before, and the service and the professional must be of the visit's clinic.
create or replace function public.appointment_items_prepare()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  service record;
begin
  if tg_op = 'INSERT' then
    select price_usd, active into service
    from public.services
    where id = new.service_id and clinic_id = new.clinic_id;
    if not found then
      raise exception 'Unknown service' using errcode = '23503';
    end if;
    if not service.active then
      raise exception 'This service is no longer offered' using errcode = 'P0001', hint = 'inactive_service';
    end if;
    new.list_price_usd := service.price_usd;
    new.price_usd := coalesce(new.price_usd, service.price_usd);
  end if;

  if new.professional_id is not null
     and (tg_op = 'INSERT' or new.professional_id is distinct from old.professional_id)
     and not exists (
       select 1 from public.profiles
       where id = new.professional_id and role in ('doctor', 'director') and clinic_id = new.clinic_id
     ) then
    raise exception 'The professional must be a doctor or the medical director'
      using errcode = 'P0001', hint = 'invalid_professional';
  end if;
  return new;
end;
$$;

-- The clinic's doctors and medical director, plus anyone already on one of
-- its visits.
create or replace function public.clinic_professionals()
returns table (id uuid, full_name text, role public.app_role)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, coalesce(nullif(btrim(p.full_name), ''), p.email, 'Sin nombre'), p.role
  from public.profiles p
  where (select public.current_app_role()) is not null
    and (
      (p.role in ('doctor', 'director') and p.clinic_id = (select public.current_clinic_id()))
      or exists (
        select 1 from public.appointment_items i
        where i.professional_id = p.id and i.clinic_id = (select public.current_clinic_id())
      )
    )
  order by 2;
$$;

create or replace function public.payments_apply_rate()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  day_rate numeric(20, 8);
begin
  select bs_per_usd into day_rate
  from public.exchange_rates
  where clinic_id = new.clinic_id and rate_date = new.paid_on;
  if day_rate is null then
    raise exception 'There is no BCV rate for %', new.paid_on using errcode = 'P0001', hint = 'missing_rate';
  end if;

  new.rate := day_rate;
  new.currency := public.payment_method_currency(new.method);
  if new.currency = 'USD' then
    new.amount_bs := round(new.amount_usd * day_rate, 2);
  else
    new.amount_usd := round(new.amount_bs / day_rate, 2);
  end if;
  return new;
end;
$$;

create or replace function public.expenses_apply_rate()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  day_rate numeric(20, 8);
begin
  select bs_per_usd into day_rate
  from public.exchange_rates
  where clinic_id = new.clinic_id and rate_date = new.spent_on;
  if day_rate is null then
    raise exception 'There is no BCV rate for %', new.spent_on using errcode = 'P0001', hint = 'missing_expense_rate';
  end if;

  new.rate := day_rate;
  if new.method in ('cash_usd', 'zelle') then
    if new.amount_usd is null or new.amount_usd <= 0 then
      raise exception 'The amount must be greater than zero' using errcode = '22023';
    end if;
    new.currency := 'USD';
    new.amount_bs := round(new.amount_usd * day_rate, 2);
  else
    if new.amount_bs is null or new.amount_bs <= 0 then
      raise exception 'The amount must be greater than zero' using errcode = '22023';
    end if;
    new.currency := 'VES';
    new.amount_usd := round(new.amount_bs / day_rate, 2);
  end if;
  return new;
end;
$$;

create or replace function public.exchange_rates_recalculate_day()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.payments set rate = new.bs_per_usd where clinic_id = new.clinic_id and paid_on = new.rate_date;
  update public.expenses set rate = new.bs_per_usd where clinic_id = new.clinic_id and spent_on = new.rate_date;
  return null;
end;
$$;

-- A member's rate is a manual one, for their clinic.
create or replace function public.set_exchange_rate(rate_day date, bs_per_usd numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  clinic constant uuid := public.current_clinic_id();
begin
  if clinic is null or not (
    (select public.can_manage_accounting())
    or ((select public.can_collect_payments()) and rate_day = public.clinic_today())
  ) then
    raise exception 'Not allowed to set the rate for %', rate_day using errcode = '42501';
  end if;
  if bs_per_usd is null or bs_per_usd <= 0 then
    raise exception 'The rate must be greater than zero' using errcode = '22023';
  end if;

  insert into public.exchange_rates (clinic_id, rate_date, bs_per_usd, updated_by, source, fecha_valor)
  values (clinic, rate_day, set_exchange_rate.bs_per_usd, (select auth.uid()), 'manual', null)
  on conflict (clinic_id, rate_date) do update
    set bs_per_usd = excluded.bs_per_usd,
        updated_by = excluded.updated_by,
        source = 'manual',
        fecha_valor = null;
end;
$$;

-- The official rate of a day for one clinic. What record_official_rate did
-- when there was one clinic.
create or replace function public.record_official_rate_for(
  clinic uuid,
  rate_day date,
  bs_per_usd numeric,
  rate_source text,
  valid_since date
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing public.exchange_rates%rowtype;
begin
  select * into existing
  from public.exchange_rates
  where clinic_id = clinic and rate_date = rate_day
  for update;

  if not found then
    insert into public.exchange_rates (clinic_id, rate_date, bs_per_usd, updated_by, source, fecha_valor, official_bs_per_usd, fetched_at)
    values (clinic, rate_day, record_official_rate_for.bs_per_usd, null, rate_source, valid_since, record_official_rate_for.bs_per_usd, now());
    return 'inserted';
  end if;

  if existing.source = 'manual' then
    update public.exchange_rates
    set official_bs_per_usd = record_official_rate_for.bs_per_usd, fetched_at = now()
    where clinic_id = clinic and rate_date = rate_day;
    return case when existing.bs_per_usd = record_official_rate_for.bs_per_usd then 'unchanged' else 'kept_manual' end;
  end if;

  -- A fetched rate follows a newer fecha valor (a provisional weekend or
  -- holiday rate replaced by the day's own), or the BCV itself correcting
  -- the same fecha valor. A mirror never replaces the BCV's own figure.
  if existing.fecha_valor is null
     or valid_since > existing.fecha_valor
     or (valid_since = existing.fecha_valor
         and rate_source = 'bcv'
         and (existing.source <> 'bcv' or existing.bs_per_usd <> record_official_rate_for.bs_per_usd)) then
    update public.exchange_rates
    set bs_per_usd = record_official_rate_for.bs_per_usd,
        official_bs_per_usd = record_official_rate_for.bs_per_usd,
        source = rate_source,
        fecha_valor = valid_since,
        fetched_at = now(),
        updated_by = null
    where clinic_id = clinic and rate_date = rate_day;
    return case when existing.bs_per_usd = record_official_rate_for.bs_per_usd then 'unchanged' else 'updated' end;
  end if;

  update public.exchange_rates set fetched_at = now() where clinic_id = clinic and rate_date = rate_day;
  return 'unchanged';
end;
$$;

revoke execute on function public.record_official_rate_for(uuid, date, numeric, text, date) from public, anon, authenticated;
grant execute on function public.record_official_rate_for(uuid, date, numeric, text, date) to service_role;

-- The scheduled job's rate goes to every clinic: the BCV rate is the same
-- for all of them. Answers what it did for the main clinic.
create or replace function public.record_official_rate(
  rate_day date,
  bs_per_usd numeric,
  rate_source text,
  valid_since date
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  clinic record;
  outcome text;
  answer text;
begin
  if bs_per_usd is null or bs_per_usd <= 0 then
    raise exception 'The rate must be greater than zero' using errcode = '22023';
  end if;
  if rate_source is null or rate_source not in ('bcv', 'dolarapi') then
    raise exception 'Unknown rate source %', rate_source using errcode = '22023';
  end if;
  if valid_since is null or valid_since > rate_day then
    raise exception 'The fecha valor must be on or before the day' using errcode = '22023';
  end if;

  for clinic in select id, is_primary from public.clinics order by is_primary desc, created_at loop
    outcome := public.record_official_rate_for(clinic.id, rate_day, bs_per_usd, rate_source, valid_since);
    if clinic.is_primary then
      answer := outcome;
    end if;
  end loop;
  return coalesce(answer, outcome, 'unchanged');
end;
$$;

create or replace function public.void_payment(payment uuid, reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select public.can_manage_accounting()) then
    raise exception 'Only administrators can void payments' using errcode = '42501';
  end if;
  update public.payments
  set voided_at = now(), voided_by = (select auth.uid()), void_reason = nullif(btrim(reason), '')
  where id = payment and voided_at is null and clinic_id = (select public.current_clinic_id());
  if not found then
    raise exception 'Payment not found or already voided' using errcode = 'P0002';
  end if;
end;
$$;

-- Calendars and online booking ---------------------------------------------------------------

create or replace function public.can_see_calendar(calendar uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.calendars c
    where c.id = calendar
      and c.clinic_id = (select public.current_clinic_id())
      and ((select public.sees_all_schedule()) or c.professional_id = (select auth.uid()))
  );
$$;

create or replace function public.calendar_professionals()
returns table (calendar_id uuid, professional_id uuid, full_name text, avatar_url text, role public.app_role)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, p.id, coalesce(nullif(btrim(p.full_name), ''), p.email, 'Sin nombre'), p.avatar_url, p.role
  from public.calendars c
  join public.profiles p on p.id = c.professional_id
  where c.clinic_id = (select public.current_clinic_id())
    and (select public.clinic_feature_on('booking'))
    and ((select public.sees_all_schedule()) or c.professional_id = (select auth.uid()));
$$;

-- Whether a booking link is taken, in any clinic: links are public and
-- unique across the platform, and a member only sees their own clinic's.
create or replace function public.calendar_slug_taken(candidate text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.calendars c where c.slug = candidate);
$$;

revoke execute on function public.calendar_slug_taken(text) from public, anon;
grant execute on function public.calendar_slug_taken(text) to authenticated;

create or replace function public.create_calendar(professional uuid, link_name text, specialty_label text, offered jsonb)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  base text;
  candidate text;
  suffix integer := 1;
  new_calendar uuid;
begin
  if not (select public.can_manage_calendars()) then
    raise exception 'Only administrators create calendars' using errcode = '42501';
  end if;

  base := btrim(left(btrim(regexp_replace(lower(extensions.unaccent(coalesce(link_name, ''))), '[^a-z0-9]+', '-', 'g'), '-'), 50), '-');
  if char_length(base) < 3 then
    base := 'medico';
  end if;
  candidate := base;
  while public.calendar_slug_taken(candidate) loop
    suffix := suffix + 1;
    candidate := base || '-' || suffix;
  end loop;

  insert into public.calendars (professional_id, slug, specialty)
  values (professional, candidate, nullif(btrim(specialty_label), ''))
  returning id into new_calendar;

  insert into public.calendar_hours (calendar_id, weekday, starts, ends)
  select new_calendar, d, time '07:30', time '12:00' from generate_series(1, 5) as d;

  perform public.save_calendar_services(new_calendar, coalesce(offered, '[]'::jsonb));
  return new_calendar;
end;
$$;

-- What the public pages may show of a clinic: its name and how to reach it.
-- Without a slug, the main clinic. Null for a clinic that is suspended.
create or replace function public.public_clinic(clinic_slug text default null)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', k.id,
    'slug', k.slug,
    'name', k.name,
    'legal_name', k.legal_name,
    'specialty', k.specialty,
    'phone', k.phone,
    'address', k.address,
    'is_primary', k.is_primary,
    'features', to_jsonb(k.features)
  )
  from public.clinics k
  where k.status = 'active'
    and case when nullif(btrim(coalesce(clinic_slug, '')), '') is null then k.is_primary
             else k.slug = lower(btrim(clinic_slug)) end;
$$;

revoke execute on function public.public_clinic(text) from public, anon, authenticated;
grant execute on function public.public_clinic(text) to service_role;

-- As before, for calendars of clinics that are active and take bookings
-- online, with the clinic the calendar belongs to.
create or replace function public.booking_calendar(calendar_slug text)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', c.id,
    'slug', c.slug,
    'name', coalesce(nullif(btrim(p.full_name), ''), 'Médico del centro'),
    'avatar_url', p.avatar_url,
    'specialty', c.specialty,
    'intro', c.intro,
    'accepting', c.accepting,
    'today', public.clinic_today(),
    'horizon_days', c.horizon_days,
    'clinic', jsonb_build_object(
      'slug', k.slug, 'name', k.name, 'legal_name', k.legal_name, 'phone', k.phone, 'address', k.address, 'is_primary', k.is_primary
    ),
    'services', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id,
               'name', s.name,
               'area', s.area,
               'minutes', cs.duration_minutes,
               'slots', case when c.accepting then (
                 select coalesce(jsonb_object_agg(f.day, f.times), '{}'::jsonb)
                 from (
                   select fs.day::text as day, jsonb_agg(to_char(fs.starts, 'HH24:MI') order by fs.starts) as times
                   from public.calendar_free_slots(c.id, s.id, public.clinic_today(), public.clinic_today() + c.horizon_days) as fs
                   group by fs.day
                 ) as f
               ) else '{}'::jsonb end
             ) order by cs.position, s.name)
      from public.calendar_services cs
      join public.services s on s.id = cs.service_id and s.active
      where cs.calendar_id = c.id
    ), '[]'::jsonb)
  )
  from public.calendars c
  join public.profiles p on p.id = c.professional_id and p.role in ('doctor', 'director')
  join public.clinics k on k.id = c.clinic_id and k.status = 'active' and 'booking' = any (k.features)
  where c.slug = lower(btrim(calendar_slug));
$$;

-- The calendars of one clinic taking bookings: the main clinic without a slug.
drop function if exists public.booking_directory();
create or replace function public.booking_directory(clinic_slug text default null)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'slug', c.slug,
           'name', coalesce(nullif(btrim(p.full_name), ''), 'Médico del centro'),
           'avatar_url', p.avatar_url,
           'specialty', c.specialty,
           'services', (
             select jsonb_agg(s.name order by cs.position, s.name)
             from public.calendar_services cs
             join public.services s on s.id = cs.service_id and s.active
             where cs.calendar_id = c.id
           )
         ) order by p.role desc, lower(coalesce(p.full_name, ''))), '[]'::jsonb)
  from public.calendars c
  join public.profiles p on p.id = c.professional_id and p.role in ('doctor', 'director')
  join public.clinics k on k.id = c.clinic_id and k.status = 'active' and 'booking' = any (k.features)
  where c.accepting
    and case when nullif(btrim(coalesce(clinic_slug, '')), '') is null then k.is_primary
             else k.slug = lower(btrim(clinic_slug)) end
    and exists (
      select 1 from public.calendar_services cs
      join public.services s on s.id = cs.service_id and s.active
      where cs.calendar_id = c.id
    );
$$;

revoke execute on function public.booking_directory(text) from public, anon, authenticated;
grant execute on function public.booking_directory(text) to service_role;

-- As before, within the calendar's clinic: the document finds the patient of
-- that clinic, and a new patient is registered in it.
create or replace function public.book_online(
  calendar uuid,
  service uuid,
  local_day date,
  local_time time,
  document_type text,
  document_number text,
  first_name text default null,
  last_name text default null,
  email text default null,
  phone text default null,
  notes text default null,
  client text default null
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  doc_type constant text := upper(btrim(coalesce(document_type, '')));
  -- "V-12.345.678" keeps its digits; a passport keeps letters too.
  doc_number constant text := case
    when upper(btrim(coalesce(document_type, ''))) = 'P'
      then regexp_replace(upper(coalesce(document_number, '')), '[^0-9A-Z]', '', 'g')
    else regexp_replace(coalesce(document_number, ''), '[^0-9]', '', 'g')
  end;
  mobile constant text := public.normalize_phone(phone);
  given_first constant text := nullif(regexp_replace(btrim(coalesce(first_name, '')), '\s+', ' ', 'g'), '');
  given_last constant text := nullif(regexp_replace(btrim(coalesce(last_name, '')), '\s+', ' ', 'g'), '');
  given_email constant text := nullif(lower(btrim(coalesce(email, ''))), '');
  given_notes constant text := nullif(btrim(left(coalesce(notes, ''), 1000)), '');
  cal record;
  minutes integer;
  service_name text;
  patient uuid;
  registered boolean := false;
  visit uuid;
begin
  delete from public.booking_attempts where created_at < now() - interval '2 days';

  if calendar is null or service is null or local_day is null or local_time is null then
    return jsonb_build_object('status', 'invalid');
  end if;

  select c.id, c.clinic_id, c.professional_id, c.accepting,
         coalesce(nullif(btrim(p.full_name), ''), 'Médico del centro') as professional_name
    into cal
  from public.calendars c
  join public.profiles p on p.id = c.professional_id and p.role in ('doctor', 'director')
  join public.clinics k on k.id = c.clinic_id and k.status = 'active' and 'booking' = any (k.features)
  where c.id = calendar;
  if not found or not cal.accepting then
    return jsonb_build_object('status', 'closed');
  end if;

  select cs.duration_minutes, s.name into minutes, service_name
  from public.calendar_services cs
  join public.services s on s.id = cs.service_id and s.active
  where cs.calendar_id = cal.id and cs.service_id = service;
  if not found then
    return jsonb_build_object('status', 'closed');
  end if;

  -- One booking at a time per calendar: the checks below and the insert do
  -- not interleave with another patient's.
  perform pg_advisory_xact_lock(hashtextextended('book_online:' || cal.id::text, 0));

  if client is not null and (
       (select count(*) from public.booking_attempts a
        where a.client_hash = client and a.created_at > now() - interval '15 minutes') >= 12
    or (select count(*) from public.booking_attempts a
        where a.client_hash = client and a.created_at > now() - interval '1 day') >= 40
  ) then
    return jsonb_build_object('status', 'rate_limited');
  end if;
  insert into public.booking_attempts (calendar_id, client_hash) values (cal.id, client);

  if (
    select count(*) from public.appointments a
    where a.source = 'online' and a.created_at > now() - interval '1 hour'
      and exists (
        select 1 from public.appointment_items i
        where i.appointment_id = a.id and i.professional_id = cal.professional_id
      )
  ) >= 20 then
    return jsonb_build_object('status', 'rate_limited');
  end if;

  -- The same document rules as the patients form: a cédula V or E has 5 to
  -- 10 digits, a passport 4 to 15 letters and digits.
  if doc_type not in ('V', 'E', 'P')
     or (doc_type = 'P' and doc_number !~ '^[0-9A-Z]{4,15}$')
     or (doc_type <> 'P' and doc_number !~ '^[0-9]{5,10}$') then
    return jsonb_build_object('status', 'invalid_document');
  end if;

  if not exists (
    select 1 from public.calendar_free_slots(cal.id, service, local_day, local_day) as f
    where f.starts = local_time
  ) then
    return jsonb_build_object('status', 'slot_taken');
  end if;

  -- A document belongs to at most one patient of a clinic (patients_document_key).
  select p.id into patient
  from public.patients p
  where p.clinic_id = cal.clinic_id and p.id_type = doc_type and p.id_number = doc_number;

  if patient is null then
    if given_first is null or given_last is null or given_email is null or mobile is null then
      return jsonb_build_object('status', 'needs_details');
    end if;
    if given_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or char_length(given_email) > 120 then
      return jsonb_build_object('status', 'invalid_email');
    end if;
    -- A Venezuelan mobile (04xx) or a number from abroad.
    if mobile like '+58%' and mobile not like '+584%' then
      return jsonb_build_object('status', 'invalid_phone');
    end if;
    if char_length(given_first) > 80 or char_length(given_last) > 80 then
      return jsonb_build_object('status', 'invalid');
    end if;

    insert into public.patients (clinic_id, first_name, last_name, id_type, id_number, phone, email, source)
    values (
      cal.clinic_id,
      given_first,
      given_last,
      doc_type,
      doc_number,
      case when mobile like '+58%' then '0' || substr(mobile, 4, 3) || '-' || substr(mobile, 7) else mobile end,
      given_email,
      'online'
    )
    on conflict (clinic_id, id_type, id_number) where id_number is not null do nothing
    returning id into patient;
    if patient is null then
      -- Registered a moment ago by someone else: use that record.
      select p.id into patient
      from public.patients p
      where p.clinic_id = cal.clinic_id and p.id_type = doc_type and p.id_number = doc_number;
    else
      registered := true;
    end if;
  end if;

  if (
    select count(*) from public.appointments a
    where a.patient_id = patient and a.source = 'online'
      and a.status in ('scheduled', 'confirmed') and a.starts_at > now()
  ) >= 3 then
    return jsonb_build_object('status', 'too_many');
  end if;

  -- The visit takes the patient's clinic and its services the visit's (tenant_inherit).
  insert into public.appointments (patient_id, starts_at, duration_minutes, source, patient_notes)
  values (patient, (local_day + local_time) at time zone 'America/Caracas', minutes, 'online', given_notes)
  returning id into visit;

  -- The centre's price and the professional's role are set and checked by
  -- the appointment_items_prepare trigger.
  insert into public.appointment_items (appointment_id, service_id, professional_id)
  values (visit, service, cal.professional_id);

  return jsonb_build_object(
    'status', 'booked',
    'day', local_day,
    'time', to_char(local_time, 'HH24:MI'),
    'minutes', minutes,
    'service', service_name,
    'professional', cal.professional_name,
    'registered', registered
  );
end;
$$;

-- WhatsApp ----------------------------------------------------------------------------------

-- Whether the member's clinic has its number connected.
create or replace function public.whatsapp_connected()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select s.connected and 'whatsapp' = any (k.features)
    from public.whatsapp_settings s
    join public.clinics k on k.id = s.clinic_id
    where s.clinic_id = (select public.current_clinic_id())
  ), false);
$$;

-- As before, with the connection and switches of the visit's clinic.
create or replace function public.whatsapp_queue_confirmation(appointment uuid)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  queued uuid;
begin
  insert into public.whatsapp_messages (kind, appointment_id, patient_id, starts_at, to_phone)
  select 'confirmation', a.id, a.patient_id, a.starts_at, p.phone_e164
  from public.appointments a
  join public.patients p on p.id = a.patient_id
  join public.whatsapp_settings s on s.clinic_id = a.clinic_id
  join public.clinics k on k.id = a.clinic_id and k.status = 'active' and 'whatsapp' = any (k.features)
  where a.id = appointment
    and s.connected
    and s.send_confirmations
    and a.status in ('scheduled', 'confirmed')
    and a.starts_at > now()
    and p.whatsapp_consent
    and public.whatsapp_reachable(p.phone_e164)
  on conflict (appointment_id, kind, starts_at) do nothing
  returning id into queued;
  return queued;
end;
$$;

-- The booking page knows the calendar, the document, day and time: the
-- calendar says which clinic's patient it is.
drop function if exists public.whatsapp_queue_online_booking(text, text, date, time, boolean);
create or replace function public.whatsapp_queue_online_booking(
  calendar uuid,
  document_type text,
  document_number text,
  local_day date,
  local_time time,
  opt_in boolean
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  patient uuid;
  visit uuid;
begin
  select p.id into patient
  from public.patients p
  join public.calendars c on c.clinic_id = p.clinic_id
  where c.id = calendar and p.id_type = document_type and p.id_number = document_number;
  if patient is null or opt_in is null then
    return null;
  end if;

  update public.patients
  set whatsapp_consent = opt_in
  where id = patient and whatsapp_consent is distinct from opt_in;

  if not opt_in then
    return null;
  end if;

  select a.id into visit
  from public.appointments a
  where a.patient_id = patient
    and a.source = 'online'
    and a.starts_at = (local_day + local_time) at time zone 'America/Caracas'
    and a.created_at > now() - interval '15 minutes'
  order by a.created_at desc
  limit 1;
  if visit is null then
    return null;
  end if;

  return public.whatsapp_queue_confirmation(visit);
end;
$$;

revoke execute on function public.whatsapp_queue_online_booking(uuid, text, text, date, time, boolean) from public, anon, authenticated;
grant execute on function public.whatsapp_queue_online_booking(uuid, text, text, date, time, boolean) to service_role;

-- As before, each visit with the connection and switches of its own clinic.
create or replace function public.whatsapp_queue_reminders()
returns setof uuid
language sql
set search_path = ''
as $$
  insert into public.whatsapp_messages (kind, appointment_id, patient_id, starts_at, to_phone)
  select 'reminder', a.id, a.patient_id, a.starts_at, p.phone_e164
  from public.appointments a
  join public.patients p on p.id = a.patient_id
  join public.whatsapp_settings s on s.clinic_id = a.clinic_id
  join public.clinics k on k.id = a.clinic_id and k.status = 'active' and 'whatsapp' = any (k.features)
  where a.starts_at > now() + interval '15 minutes'
    and a.starts_at <= now() + interval '60 minutes'
    and s.connected
    and s.send_reminders
    and a.status in ('scheduled', 'confirmed')
    and p.whatsapp_consent
    and public.whatsapp_reachable(p.phone_e164)
    and not exists (
      select 1
      from public.whatsapp_messages c
      where c.appointment_id = a.id
        and c.kind = 'confirmation'
        and c.starts_at = a.starts_at
        and c.status in ('sending', 'sent', 'delivered', 'read')
        and c.created_at > a.starts_at - interval '3 hours'
    )
  on conflict (appointment_id, kind, starts_at) do nothing
  returning id;
$$;

-- As before, plus the clinic of each message: the sender uses that clinic's number.
drop function if exists public.whatsapp_outbox(uuid[]);
create or replace function public.whatsapp_outbox(messages uuid[])
returns table (
  id uuid,
  clinic_id uuid,
  kind text,
  status text,
  to_phone text,
  starts_at timestamptz,
  visit_status public.appointment_status,
  visit_starts_at timestamptz,
  first_name text,
  consent boolean,
  professional text,
  area public.service_area
)
language sql
stable
set search_path = ''
as $$
  select
    m.id,
    m.clinic_id,
    m.kind,
    m.status,
    m.to_phone,
    m.starts_at,
    a.status,
    a.starts_at,
    p.first_name,
    p.whatsapp_consent,
    (
      select nullif(btrim(pr.full_name), '')
      from public.appointment_items i
      join public.profiles pr on pr.id = i.professional_id
      where i.appointment_id = a.id
      order by i.created_at, i.id
      limit 1
    ),
    (
      select s.area
      from public.appointment_items i
      join public.services s on s.id = i.service_id
      where i.appointment_id = a.id
      order by i.created_at, i.id
      limit 1
    )
  from public.whatsapp_messages m
  join public.appointments a on a.id = m.appointment_id
  join public.patients p on p.id = m.patient_id
  where m.id = any (messages);
$$;

revoke execute on function public.whatsapp_outbox(uuid[]) from public, anon, authenticated;
grant execute on function public.whatsapp_outbox(uuid[]) to service_role;

-- As before, among the messages of one clinic: the webhook says which
-- clinic's number the answer came to.
drop function if exists public.whatsapp_reply_target(text, text, text);
create or replace function public.whatsapp_reply_target(clinic uuid, conversation text, phone text, quoted text default null)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  target uuid;
  visits integer;
begin
  if coalesce(quoted, '') <> '' then
    select m.id into target from public.whatsapp_messages m where m.clinic_id = clinic and m.wamid = quoted;
    if target is not null then
      return jsonb_build_object('message', target, 'candidates', 1);
    end if;
  end if;

  with recent as (
    select m.id, m.appointment_id, coalesce(m.sent_at, m.created_at) as sent_on
    from public.whatsapp_messages m
    join public.appointments a on a.id = m.appointment_id
    where m.clinic_id = clinic
      and m.kind in ('confirmation', 'reminder')
      and m.status in ('sent', 'delivered', 'read')
      and m.starts_at = a.starts_at
      and a.starts_at > now() - interval '12 hours'
      and a.status in ('scheduled', 'confirmed')
      and (
        (coalesce(conversation, '') <> '' and m.conversation_id = conversation)
        or (coalesce(phone, '') <> '' and m.to_phone = phone)
      )
  )
  select count(distinct r.appointment_id), (select r2.id from recent r2 order by r2.sent_on desc limit 1)
  into visits, target
  from recent r;

  if visits = 1 then
    return jsonb_build_object('message', target, 'candidates', 1);
  end if;
  return jsonb_build_object('message', null, 'candidates', visits);
end;
$$;

revoke execute on function public.whatsapp_reply_target(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.whatsapp_reply_target(uuid, text, text, text) to service_role;

-- As before, with the connection and switch of the visit's clinic.
create or replace function public.whatsapp_queue_doctor_alert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.professional_id is null
     or (tg_op = 'UPDATE' and new.professional_id is not distinct from old.professional_id) then
    return null;
  end if;

  begin
    insert into public.whatsapp_doctor_alerts (appointment_id, professional_id, starts_at, to_phone)
    select a.id, d.professional_id, a.starts_at, d.phone
    from public.appointments a
    join public.whatsapp_doctor_phones d on d.professional_id = new.professional_id and d.clinic_id = a.clinic_id
    join public.whatsapp_settings s on s.clinic_id = a.clinic_id
    join public.clinics k on k.id = a.clinic_id and k.status = 'active' and 'whatsapp' = any (k.features)
    where a.id = new.appointment_id
      and s.connected
      and s.send_doctor_alerts
      and a.status in ('scheduled', 'confirmed')
      and a.starts_at > now()
    on conflict (appointment_id, professional_id) do nothing;
  exception when others then
    raise warning 'whatsapp_queue_doctor_alert: % (%)', sqlerrm, sqlstate;
  end;
  return null;
end;
$$;

drop function if exists public.whatsapp_doctor_alert_outbox(uuid[]);
create or replace function public.whatsapp_doctor_alert_outbox(alerts uuid[])
returns table (
  id uuid,
  clinic_id uuid,
  status text,
  professional_id uuid,
  phone text,
  visit_status public.appointment_status,
  visit_starts_at timestamptz,
  on_visit boolean,
  first_name text,
  last_name text,
  services text
)
language sql
stable
set search_path = ''
as $$
  select
    al.id,
    al.clinic_id,
    al.status,
    al.professional_id,
    d.phone,
    a.status,
    a.starts_at,
    exists (
      select 1 from public.appointment_items i
      where i.appointment_id = a.id and i.professional_id = al.professional_id
    ),
    p.first_name,
    p.last_name,
    (
      select string_agg(s.name, ' · ' order by i.created_at, s.name, i.id)
      from public.appointment_items i
      join public.services s on s.id = i.service_id
      where i.appointment_id = a.id and i.professional_id = al.professional_id
    )
  from public.whatsapp_doctor_alerts al
  join public.appointments a on a.id = al.appointment_id
  join public.patients p on p.id = a.patient_id
  left join public.whatsapp_doctor_phones d on d.professional_id = al.professional_id
  where al.id = any (alerts);
$$;

revoke execute on function public.whatsapp_doctor_alert_outbox(uuid[]) from public, anon, authenticated;
grant execute on function public.whatsapp_doctor_alert_outbox(uuid[]) to service_role;

-- Laboratory ----------------------------------------------------------------------------------

-- As before, and numbers the report within its clinic.
create or replace function public.lab_reports_prepare()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtextextended('lab_report_number:' || new.clinic_id::text, 0));
    select coalesce(max(number), 0) + 1 into new.number from public.lab_reports where clinic_id = new.clinic_id;
  else
    if new.patient_id is distinct from old.patient_id then
      raise exception 'A report cannot move to another patient' using errcode = 'P0001';
    end if;
    new.number := old.number;
    new.updated_at := now();
    new.updated_by := (select auth.uid());
  end if;

  new.summary := case
    when jsonb_typeof(new.sections) = 'array' then coalesce(
      array(
        select left(btrim(section ->> 'title'), 80)
        from jsonb_array_elements(new.sections) with ordinality as s (section, position)
        where jsonb_typeof(section) = 'object' and coalesce(btrim(section ->> 'title'), '') <> ''
        order by position
      ),
      '{}'
    )
    else '{}'
  end;

  if new.appointment_id is not null
     and (tg_op = 'INSERT' or new.appointment_id is distinct from old.appointment_id)
     and not exists (
       select 1 from public.appointments where id = new.appointment_id and patient_id = new.patient_id
     ) then
    raise exception 'The visit belongs to another patient' using errcode = 'P0001', hint = 'invalid_visit';
  end if;
  return new;
end;
$$;

-- As before, for a report of the member's clinic, signed by that clinic's bioanalyst.
create or replace function public.finalize_lab_report(report uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.lab_reports%rowtype;
  p public.patients%rowtype;
  s public.lab_settings%rowtype;
  stamp timestamptz := now();
  v_patient jsonb;
  v_signer jsonb;
begin
  if not ((select public.can_build_lab_reports()) and (select public.clinic_feature_on('lab'))) then
    raise exception 'Only doctors and administrators validate lab reports' using errcode = '42501';
  end if;

  select * into r
  from public.lab_reports
  where id = report and clinic_id = (select public.current_clinic_id())
  for update;
  if not found or not (public.sees_patient(r.patient_id) or r.created_by = (select auth.uid())) then
    raise exception 'Unknown report' using errcode = 'P0002';
  end if;
  if r.status <> 'draft' then
    raise exception 'The report is already validated' using errcode = 'P0001', hint = 'already_final';
  end if;
  if not exists (
    select 1
    from jsonb_array_elements(r.sections) as section,
         jsonb_array_elements(case when jsonb_typeof(section -> 'rows') = 'array' then section -> 'rows' else '[]'::jsonb end) as item
    where coalesce(btrim(item ->> 'value'), '') <> ''
  ) then
    raise exception 'The report has no results' using errcode = 'P0001', hint = 'empty_report';
  end if;

  select * into s from public.lab_settings where clinic_id = r.clinic_id;
  if not found then
    raise exception 'Nobody signs lab reports yet' using errcode = 'P0001', hint = 'missing_signer';
  end if;
  select * into p from public.patients where id = r.patient_id;

  v_patient := jsonb_build_object(
    'first_name', p.first_name,
    'last_name', p.last_name,
    'id_type', p.id_type,
    'id_number', p.id_number,
    'birth_date', p.birth_date,
    'sex', p.sex
  );
  v_signer := jsonb_build_object(
    'name', s.signer_name,
    'title', s.signer_title,
    'id_number', s.signer_id_number,
    'registry', s.signer_registry,
    'college', s.signer_college
  );

  update public.lab_reports
  set status = 'final',
      finalized_at = stamp,
      finalized_by = (select auth.uid()),
      patient_snapshot = v_patient,
      signer = v_signer
  where id = report;

  insert into public.lab_report_versions (
    report_id, revision, patient_type, sampled_at, requested_by, notes, sections,
    patient_snapshot, signer, finalized_at, finalized_by
  )
  values (
    r.id, r.revision, r.patient_type, r.sampled_at, r.requested_by, r.notes, r.sections,
    v_patient, v_signer, stamp, (select auth.uid())
  )
  on conflict (report_id, revision) do update
    set patient_type = excluded.patient_type,
        sampled_at = excluded.sampled_at,
        requested_by = excluded.requested_by,
        notes = excluded.notes,
        sections = excluded.sections,
        patient_snapshot = excluded.patient_snapshot,
        signer = excluded.signer,
        finalized_at = excluded.finalized_at,
        finalized_by = excluded.finalized_by;

  return stamp;
end;
$$;

create or replace function public.reopen_lab_report(report uuid, reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.lab_reports%rowtype;
begin
  if not ((select public.can_build_lab_reports()) and (select public.clinic_feature_on('lab'))) then
    raise exception 'Only doctors and administrators correct lab reports' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(reason, ''))) not between 3 and 300 then
    raise exception 'Say why the report is corrected' using errcode = '22023', hint = 'missing_reason';
  end if;

  select * into r
  from public.lab_reports
  where id = report and clinic_id = (select public.current_clinic_id())
  for update;
  if not found or not (public.sees_patient(r.patient_id) or r.created_by = (select auth.uid())) then
    raise exception 'Unknown report' using errcode = 'P0002';
  end if;
  if r.status <> 'final' then
    raise exception 'The report is not validated' using errcode = 'P0001', hint = 'not_final';
  end if;
  if r.revision >= 99 then
    raise exception 'Too many corrections' using errcode = 'P0001';
  end if;

  update public.lab_reports
  set status = 'draft',
      revision = r.revision + 1,
      reopened_at = now(),
      reopened_by = (select auth.uid()),
      reopen_reason = btrim(reason),
      finalized_at = null,
      finalized_by = null,
      patient_snapshot = null,
      signer = null
  where id = report;
end;
$$;

-- Leads ----------------------------------------------------------------------------------------

-- As before, for the clinic whose number the message came to.
drop function if exists public.lead_receive_message(text, text, text, text, text, timestamptz);
create or replace function public.lead_receive_message(
  clinic uuid,
  phone text,
  body text,
  wamid text default null,
  conversation text default null,
  profile_name text default null,
  received_at timestamptz default null
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  mobile constant text := public.normalize_phone(phone);
  text_in constant text := left(btrim(coalesce(body, '')), 4096);
  stamp constant timestamptz := coalesce(received_at, now());
  target uuid;
  created boolean := false;
  name text;
begin
  if clinic is null or mobile is null or text_in = '' then
    return null;
  end if;
  if not exists (select 1 from public.clinics k where k.id = clinic and k.status = 'active' and 'leads' = any (k.features)) then
    return null;
  end if;

  select l.id into target
  from public.leads l
  where l.clinic_id = clinic and l.phone_e164 = mobile
  order by (l.patient_id is null and l.stage <> 'lost') desc, l.created_at desc
  limit 1;

  if target is null then
    if not coalesce((select s.capture_whatsapp_leads from public.whatsapp_settings s where s.clinic_id = clinic), false)
       or exists (select 1 from public.patients p where p.clinic_id = clinic and p.phone_e164 = mobile)
       or exists (select 1 from public.whatsapp_doctor_phones d where d.clinic_id = clinic and d.phone = mobile) then
      return null;
    end if;
    name := nullif(left(regexp_replace(btrim(coalesce(profile_name, '')), '\s+', ' ', 'g'), 80), '');
    insert into public.leads (clinic_id, first_name, phone, source, whatsapp_consent, message)
    values (clinic, coalesce(name, 'Contacto de WhatsApp'), mobile, 'whatsapp', true, left(text_in, 1000))
    returning id into target;
    created := true;
  end if;

  if coalesce(wamid, '') <> '' and exists (select 1 from public.lead_messages m where m.wamid = lead_receive_message.wamid) then
    return jsonb_build_object('lead', target, 'created', false, 'duplicate', true);
  end if;

  insert into public.lead_messages (lead_id, direction, body, status, wamid, conversation_id, created_at, sent_at)
  values (target, 'in', text_in, 'received', nullif(wamid, ''), nullif(conversation, ''), stamp, stamp);

  update public.leads l
  set last_inbound_at = greatest(coalesce(l.last_inbound_at, stamp), stamp),
      last_activity_at = now(),
      whatsapp_conversation_id = coalesce(nullif(conversation, ''), l.whatsapp_conversation_id),
      -- Writing first is consent to an answer; an explicit opt-out withdraws it.
      whatsapp_consent = case
        when upper(btrim(text_in)) in ('BAJA', 'STOP', 'PARAR', 'CANCELAR SUSCRIPCION', 'CANCELAR SUSCRIPCIÓN') then false
        when l.whatsapp_consent is null then true
        else l.whatsapp_consent
      end
  where l.id = target;

  return jsonb_build_object('lead', target, 'created', created);
end;
$$;

revoke execute on function public.lead_receive_message(uuid, text, text, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.lead_receive_message(uuid, text, text, text, text, text, timestamptz) to service_role;

-- As before. The lead goes to the clinic of the campaign in the link; without
-- a campaign, to the clinic named in the link (clinic_slug), or the main one.
-- Answers 'closed' when that clinic does not take leads.
drop function if exists public.capture_lead(text, text, text, text, text, text, text, text, boolean, text);
create or replace function public.capture_lead(
  first_name text,
  last_name text,
  phone text,
  email text default null,
  interest text default null,
  message text default null,
  campaign_code text default null,
  utm_source text default null,
  consent boolean default false,
  client text default null,
  clinic_slug text default null
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  mobile constant text := public.normalize_phone(phone);
  given_first constant text := nullif(left(regexp_replace(btrim(coalesce(first_name, '')), '\s+', ' ', 'g'), 80), '');
  given_last constant text := nullif(left(regexp_replace(btrim(coalesce(last_name, '')), '\s+', ' ', 'g'), 80), '');
  given_email constant text := nullif(left(lower(btrim(coalesce(email, ''))), 120), '');
  given_message constant text := nullif(left(btrim(coalesce(message, '')), 1000), '');
  given_area public.service_area;
  campaign record;
  clinic uuid;
  channel text;
  target uuid;
  status text;
begin
  delete from public.lead_capture_attempts where created_at < now() - interval '2 days';

  if (client is not null and (
       (select count(*) from public.lead_capture_attempts a where a.client_hash = client and a.created_at > now() - interval '15 minutes') >= 5
    or (select count(*) from public.lead_capture_attempts a where a.client_hash = client and a.created_at > now() - interval '1 day') >= 20))
    or (select count(*) from public.lead_capture_attempts a where a.created_at > now() - interval '1 hour') >= 120 then
    return jsonb_build_object('status', 'rate_limited');
  end if;
  insert into public.lead_capture_attempts (client_hash) values (client);

  if given_first is null then
    return jsonb_build_object('status', 'invalid');
  end if;
  if mobile is null or not public.whatsapp_reachable(mobile) then
    return jsonb_build_object('status', 'invalid_phone');
  end if;
  if given_email is not null and given_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    return jsonb_build_object('status', 'invalid_email');
  end if;
  if interest in ('medicina', 'odontologia', 'bioanalisis') then
    given_area := interest::public.service_area;
  end if;

  select c.id, c.channel, c.clinic_id into campaign
  from public.ad_campaigns c
  where c.code = lower(btrim(coalesce(campaign_code, '')));

  select k.id into clinic
  from public.clinics k
  where k.status = 'active'
    and 'leads' = any (k.features)
    and case when campaign.clinic_id is not null then k.id = campaign.clinic_id
             when nullif(btrim(coalesce(clinic_slug, '')), '') is not null then k.slug = lower(btrim(clinic_slug))
             else k.is_primary end;
  if clinic is null then
    return jsonb_build_object('status', 'closed');
  end if;

  channel := coalesce(campaign.channel, case lower(btrim(coalesce(utm_source, '')))
    when 'instagram' then 'instagram' when 'ig' then 'instagram'
    when 'facebook' then 'facebook' when 'fb' then 'facebook' when 'meta' then 'facebook'
    when 'google' then 'google' when 'tiktok' then 'tiktok'
    when 'whatsapp' then 'whatsapp' when 'wa' then 'whatsapp'
    else 'web' end);

  perform pg_advisory_xact_lock(hashtextextended('capture_lead:' || clinic::text || ':' || mobile, 0));

  select l.id into target
  from public.leads l
  where l.clinic_id = clinic and l.phone_e164 = mobile and l.patient_id is null and l.stage <> 'lost';

  if target is null then
    insert into public.leads (clinic_id, first_name, last_name, phone, email, interest, message, source, campaign_id, whatsapp_consent)
    values (clinic, given_first, given_last, mobile, given_email, given_area, given_message, channel, campaign.id,
            case when consent then true end)
    returning id into target;
    status := 'created';
  else
    update public.leads l
    set last_name = coalesce(l.last_name, given_last),
        email = coalesce(l.email, given_email),
        interest = coalesce(given_area, l.interest),
        campaign_id = coalesce(l.campaign_id, campaign.id),
        whatsapp_consent = case when consent then true else l.whatsapp_consent end,
        last_activity_at = now()
    where l.id = target;
    status := 'updated';
  end if;

  insert into public.lead_activities (lead_id, kind, body, author_id)
  values (target, 'form', coalesce(given_message, 'Pidió información desde el formulario.'), null);

  return jsonb_build_object(
    'status', status,
    'lead', target,
    'clinic', clinic,
    'welcome', consent and not exists (
      select 1 from public.lead_messages m
      where m.lead_id = target and m.direction = 'out' and m.created_at > now() - interval '1 day'
    )
  );
end;
$$;

revoke execute on function public.capture_lead(text, text, text, text, text, text, text, text, boolean, text, text) from public, anon, authenticated;
grant execute on function public.capture_lead(text, text, text, text, text, text, text, text, boolean, text, text) to service_role;

-- As before, for a lead and a patient of the member's clinic.
create or replace function public.convert_lead(lead uuid, patient uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.leads%rowtype;
  clinic constant uuid := public.current_clinic_id();
begin
  if clinic is null or not ((select public.can_manage_schedule()) and (select public.clinic_feature_on('leads'))) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select * into l from public.leads where id = lead and clinic_id = clinic for update;
  if not found or not exists (select 1 from public.patients p where p.id = patient and p.clinic_id = clinic) then
    raise exception 'Unknown lead or patient' using errcode = 'P0002';
  end if;
  if l.patient_id = patient then
    return 'already';
  end if;
  if l.patient_id is not null then
    raise exception 'The lead is another patient already' using errcode = '23514', hint = 'lead_converted';
  end if;

  update public.leads
  set patient_id = patient, converted_at = coalesce(converted_at, now()), stage = 'won', last_activity_at = now()
  where id = l.id;

  if l.whatsapp_consent then
    update public.patients set whatsapp_consent = true where id = patient and whatsapp_consent is null;
  end if;

  insert into public.lead_activities (lead_id, kind, from_stage, to_stage, body, author_id)
  values (l.id, 'converted', l.stage, 'won', 'Registrado como paciente', auth.uid());
  return 'converted';
end;
$$;

-- As before, among the leads of the patient's clinic.
create or replace function public.patients_link_lead()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.leads%rowtype;
begin
  if new.phone_e164 is null then
    return null;
  end if;
  select * into l
  from public.leads
  where clinic_id = new.clinic_id and phone_e164 = new.phone_e164 and patient_id is null
  order by (stage <> 'lost') desc, created_at desc
  limit 1
  for update;
  if not found then
    return null;
  end if;

  update public.leads
  set patient_id = new.id, converted_at = now(), stage = 'won', last_activity_at = now()
  where id = l.id;

  if l.whatsapp_consent and new.whatsapp_consent is null then
    update public.patients set whatsapp_consent = true where id = new.id;
  end if;

  insert into public.lead_activities (lead_id, kind, from_stage, to_stage, body, author_id)
  values (l.id, 'converted', l.stage, 'won',
          case when new.source = 'online' then 'Agendó en línea y quedó registrado como paciente'
               else 'Registrado como paciente' end,
          auth.uid());
  return null;
end;
$$;

-- The platform ---------------------------------------------------------------------------------

-- A new clinic starts with its WhatsApp switches (not connected) and the
-- official rates of the last days, so it can take payments from day one.
create or replace function public.clinics_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.whatsapp_settings (clinic_id) values (new.id) on conflict do nothing;

  insert into public.exchange_rates (clinic_id, rate_date, bs_per_usd, updated_by, source, fecha_valor, official_bs_per_usd, fetched_at)
  select new.id, r.rate_date, r.bs_per_usd, null, r.source, r.fecha_valor, r.official_bs_per_usd, r.fetched_at
  from public.exchange_rates r
  join public.clinics k on k.id = r.clinic_id and k.is_primary
  where r.source <> 'manual' and r.rate_date >= public.clinic_today() - 15
  on conflict do nothing;
  return null;
end;
$$;

revoke execute on function public.clinics_after_insert() from public, anon, authenticated;

create trigger clinics_after_insert
  after insert on public.clinics
  for each row execute function public.clinics_after_insert();

-- The platform always keeps someone who can run it.
create or replace function public.platform_admins_keep_one()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.platform_admins where user_id <> old.user_id) then
    raise exception 'The platform needs at least one administrator' using errcode = 'P0001', hint = 'last_platform_admin';
  end if;
  return old;
end;
$$;

revoke execute on function public.platform_admins_keep_one() from public, anon, authenticated;

create trigger platform_admins_keep_one
  before delete on public.platform_admins
  for each row execute function public.platform_admins_keep_one();

alter table public.clinics enable row level security;
alter table public.platform_admins enable row level security;

-- A member reads their own clinic (its name and features); platform
-- administrators read and write them all.
create policy "clinics_select" on public.clinics
  for select to authenticated
  using (id = (select public.current_clinic_id()) or (select public.is_platform_admin()));

create policy "clinics_insert_platform" on public.clinics
  for insert to authenticated
  with check ((select public.is_platform_admin()) and not is_primary);

create policy "clinics_update_platform" on public.clinics
  for update to authenticated
  using ((select public.is_platform_admin()))
  with check ((select public.is_platform_admin()));

revoke all on public.clinics from anon, authenticated;
grant select on public.clinics to authenticated;
grant insert (slug, name, legal_name, rif, specialty, phone, address, features) on public.clinics to authenticated;
grant update (slug, name, legal_name, rif, specialty, phone, address, features, status) on public.clinics to authenticated;

create policy "platform_admins_select" on public.platform_admins
  for select to authenticated
  using ((select public.is_platform_admin()));

create policy "platform_admins_insert" on public.platform_admins
  for insert to authenticated
  with check ((select public.is_platform_admin()));

-- Each one chooses the clinic they work in.
create policy "platform_admins_update_own" on public.platform_admins
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Another administrator takes someone off the platform; nobody removes themselves.
create policy "platform_admins_delete" on public.platform_admins
  for delete to authenticated
  using ((select public.is_platform_admin()) and user_id <> (select auth.uid()));

revoke all on public.platform_admins from anon, authenticated;
grant select, delete on public.platform_admins to authenticated;
grant insert (user_id) on public.platform_admins to authenticated;
grant update (active_clinic_id) on public.platform_admins to authenticated;

-- Every clinic at a glance, for the platform's home: its people, its
-- patients, this month's visits and what it collected. Counts only, never a
-- patient's data.
create or replace function public.platform_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  month_start constant date := date_trunc('month', public.clinic_today()::timestamp)::date;
  result jsonb;
begin
  if not (select public.is_platform_admin()) then
    raise exception 'Only platform administrators' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'members', (select count(*) from public.profiles p where p.clinic_id = c.id and p.role is not null),
    'doctors', (select count(*) from public.profiles p where p.clinic_id = c.id and p.role in ('doctor', 'director')),
    'patients', (select count(*) from public.patients p where p.clinic_id = c.id),
    'visits_month', (
      select count(*) from public.appointments a
      where a.clinic_id = c.id
        and a.starts_on >= month_start and a.starts_on < (month_start + interval '1 month')::date
        and a.status not in ('cancelled', 'no_show')
    ),
    'visits_upcoming', (
      select count(*) from public.appointments a
      where a.clinic_id = c.id and a.starts_at > now() and a.status in ('scheduled', 'confirmed')
    ),
    'collected_month_usd', (
      select coalesce(sum(p.amount_usd), 0) from public.payments p
      where p.clinic_id = c.id and p.voided_at is null
        and p.paid_on >= month_start and p.paid_on < (month_start + interval '1 month')::date
    ),
    'last_visit_booked_at', (select max(a.created_at) from public.appointments a where a.clinic_id = c.id)
  )), '[]'::jsonb)
  into result
  from public.clinics c;
  return result;
end;
$$;

revoke execute on function public.platform_overview() from public, anon;
grant execute on function public.platform_overview() to authenticated;

-- What the app needs to know about the signed-in member in one call: whether
-- they run the platform, their role, and the clinic they are working in with
-- its features. `clinic` is null without one (or when it is suspended).
create or replace function public.my_context()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'platform_admin', pa.user_id is not null,
    'home_clinic_id', p.clinic_id,
    'role', case when c.id is null then null when pa.user_id is not null then 'admin' else p.role::text end,
    'clinic', case when c.id is not null then jsonb_build_object(
      'id', c.id,
      'slug', c.slug,
      'name', c.name,
      'specialty', c.specialty,
      'is_primary', c.is_primary,
      'status', c.status,
      'features', to_jsonb(c.features)
    ) end
  )
  from public.profiles p
  left join public.platform_admins pa on pa.user_id = p.id
  left join public.clinics c
    on c.id = coalesce(pa.active_clinic_id, p.clinic_id)
   and (c.status = 'active' or pa.user_id is not null)
  where p.id = (select auth.uid());
$$;

revoke execute on function public.my_context() from public, anon;
grant execute on function public.my_context() to authenticated;

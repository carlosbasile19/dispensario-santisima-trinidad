-- Mascotas. The laboratory also runs blood tests on pets, so a pet is a
-- patient too: the same table, so its visits, payments, lab reports and the
-- WhatsApp message that carries its results work as they do for a person.
--
-- · kind: 'person' (everyone so far) or 'pet'. Set when registered, never changed.
-- · A pet has a species (and a breed), no document of its own, and an owner:
--   owner_first_name, owner_last_name and, optionally, the owner's cédula.
--   Its phone, email, address and WhatsApp consent are the owner's.
-- · A pet's last_name is its owner's, kept by the database: "Max Pérez" sorts
--   and is found with the family, and every list that prints a name still works.
-- · Searching finds a pet by its name, its owner's name or the owner's cédula.
-- · The owner's cédula opens the results PDF sent by WhatsApp, and the owner
--   is the one greeted in the WhatsApp messages about the pet's visits.

alter table public.patients
  add column kind text not null default 'person',
  add column species text,
  add column breed text,
  add column owner_first_name text,
  add column owner_last_name text,
  add column owner_id_type text,
  add column owner_id_number text;

alter table public.patients
  add constraint patients_kind_check check (kind in ('person', 'pet')),
  add constraint patients_species_check
    check (species in ('perro', 'gato', 'conejo', 'ave', 'roedor', 'reptil', 'equino', 'otro')),
  add constraint patients_breed_check check (char_length(btrim(breed)) between 1 and 60),
  add constraint patients_owner_first_name_check check (char_length(btrim(owner_first_name)) between 1 and 80),
  add constraint patients_owner_last_name_check check (char_length(btrim(owner_last_name)) between 1 and 80),
  add constraint patients_owner_id_type_check check (owner_id_type in ('V', 'E', 'P')),
  add constraint patients_owner_id_number_check check (owner_id_number ~ '^[0-9A-Z]{4,15}$'),
  add constraint patients_owner_document_complete check ((owner_id_type is null) = (owner_id_number is null)),
  -- A person has no species or owner. A pet has both, and no document of its own.
  add constraint patients_kind_fields check (
    case
      when kind = 'pet' then
        species is not null and owner_first_name is not null and owner_last_name is not null
        and id_type is null and id_number is null
      else
        species is null and breed is null and owner_first_name is null and owner_last_name is null
        and owner_id_type is null and owner_id_number is null
    end
  );

comment on column public.patients.kind is
  'person or pet. A pet''s phone, email, address and WhatsApp consent are its owner''s; its last_name is the owner''s.';

create or replace function public.patients_pet_family_name()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.kind is distinct from old.kind then
    raise exception 'A patient cannot change between person and pet' using errcode = 'P0001';
  end if;
  if new.kind = 'pet' then
    new.last_name := btrim(new.owner_last_name);
  end if;
  return new;
end;
$$;

create trigger patients_pet_family_name
  before insert or update on public.patients
  for each row execute function public.patients_pet_family_name();

-- The Mascotas list: few rows, ordered like the patients.
create index patients_pets_name_idx on public.patients (clinic_id, lower(last_name), lower(first_name), id)
  where kind = 'pet';

-- The front desk registers pets like patients (the same policies decide). The
-- kind is chosen once, when the record is created.
grant insert (kind, species, breed, owner_first_name, owner_last_name, owner_id_type, owner_id_number)
  on public.patients to authenticated;
grant update (species, breed, owner_first_name, owner_last_name, owner_id_type, owner_id_number)
  on public.patients to authenticated;

-- Search ---------------------------------------------------------------------------------------

-- As before, and a pet is also found by its owner's first name and cédula
-- (its last_name already is the owner's).
create or replace function public.search_patients(query text default '', max_rows integer default 50)
returns setof public.patients
language sql
stable
set search_path = ''
as $$
  with q as (
    select array_remove(
             regexp_split_to_array(extensions.unaccent(lower(btrim(coalesce(query, '')))), '\s+'), ''
           ) as words,
           regexp_replace(coalesce(query, ''), '[^0-9]', '', 'g') as digits
  )
  select p.*
  from public.patients p, q
  where cardinality(q.words) = 0
     or not exists (
       select 1 from unnest(q.words) as word
       where strpos(extensions.unaccent(lower(p.first_name || ' ' || p.last_name || coalesce(' ' || p.owner_first_name, ''))), word) = 0
     )
     or (
       char_length(q.digits) >= 3
       and (strpos(coalesce(p.id_number, ''), q.digits) > 0 or strpos(coalesce(p.owner_id_number, ''), q.digits) > 0)
     )
  order by lower(p.last_name), lower(p.first_name)
  limit least(greatest(coalesce(max_rows, 50), 1), 200);
$$;

-- The Pacientes and Mascotas lists: one kind each (patient_kind null: both).
drop function public.search_patients_page(text, integer, integer);
create function public.search_patients_page(
  query text default '', page_offset integer default 0, page_size integer default 51,
  patient_kind text default 'person'
)
returns table (
  id uuid, first_name text, last_name text, id_type text, id_number text,
  birth_date date, phone text, created_at timestamptz,
  kind text, sex text, species text, breed text,
  owner_first_name text, owner_last_name text, owner_id_type text, owner_id_number text
)
language sql stable security invoker
set search_path = ''
as $$
  with q as (
    select array_remove(
      regexp_split_to_array(extensions.unaccent(lower(btrim(left(coalesce(query, ''), 80)))), '\s+'), ''
    ) as words,
    regexp_replace(left(coalesce(query, ''), 80), '[^0-9]', '', 'g') as digits
  )
  select p.id, p.first_name, p.last_name, p.id_type, p.id_number,
         p.birth_date, p.phone, p.created_at,
         p.kind, p.sex, p.species, p.breed,
         p.owner_first_name, p.owner_last_name, p.owner_id_type, p.owner_id_number
  from public.patients p, q
  where (patient_kind is null or p.kind = patient_kind)
    and (
      cardinality(q.words) = 0
      or not exists (
        select 1 from unnest(q.words) as word
        where strpos(extensions.unaccent(lower(p.first_name || ' ' || p.last_name || coalesce(' ' || p.owner_first_name, ''))), word) = 0
      )
      or (
        char_length(q.digits) >= 3
        and (strpos(coalesce(p.id_number, ''), q.digits) > 0 or strpos(coalesce(p.owner_id_number, ''), q.digits) > 0)
      )
    )
  order by lower(p.last_name), lower(p.first_name), p.id
  limit least(greatest(coalesce(page_size, 51), 1), 101)
  offset least(greatest(coalesce(page_offset, 0), 0), 1000000);
$$;

revoke execute on function public.search_patients_page(text, integer, integer, text) from public, anon;
grant execute on function public.search_patients_page(text, integer, integer, text) to authenticated;

-- As before, with the same matching as the patient search.
create or replace function public.search_lab_reports_page(
  query text default '', report_status public.lab_report_status default null,
  patient uuid default null, page_offset integer default 0, page_size integer default 51
)
returns setof public.lab_reports
language sql stable security invoker
set search_path = ''
as $$
  with q as (
    select array_remove(
      regexp_split_to_array(extensions.unaccent(lower(btrim(left(coalesce(query, ''), 80)))), '\s+'), ''
    ) as words,
    regexp_replace(left(coalesce(query, ''), 80), '[^0-9]', '', 'g') as digits
  )
  select r.*
  from public.lab_reports r, q
  where (report_status is null or r.status = report_status)
    and (patient is null or r.patient_id = patient)
    and (cardinality(q.words) = 0 or exists (
      select 1 from public.patients p
      where p.id = r.patient_id
        and (
          not exists (
            select 1 from unnest(q.words) as word
            where strpos(extensions.unaccent(lower(p.first_name || ' ' || p.last_name || coalesce(' ' || p.owner_first_name, ''))), word) = 0
          )
          or (
            char_length(q.digits) >= 3
            and (strpos(coalesce(p.id_number, ''), q.digits) > 0 or strpos(coalesce(p.owner_id_number, ''), q.digits) > 0)
          )
        )
    ))
  order by r.updated_at desc, r.id desc
  limit least(greatest(coalesce(page_size, 51), 1), 101)
  offset least(greatest(coalesce(page_offset, 0), 0), 1000000);
$$;

-- Laboratory -----------------------------------------------------------------------------------

-- As before. A pet's report also keeps its species, breed and owner as they
-- were when it was validated (a person's copy is unchanged).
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
  ) || case
    when p.kind = 'pet' then jsonb_build_object(
      'kind', 'pet',
      'species', p.species,
      'breed', p.breed,
      'owner_first_name', p.owner_first_name,
      'owner_last_name', p.owner_last_name,
      'owner_id_type', p.owner_id_type,
      'owner_id_number', p.owner_id_number
    )
    else '{}'::jsonb
  end;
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

-- WhatsApp -------------------------------------------------------------------------------------

-- As before, but a message about a pet's visit greets its owner.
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
    case when p.kind = 'pet' then p.owner_first_name else p.first_name end,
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

-- As before; a pet reaches the doctor as "Max (mascota de Juan Pérez)".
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
    case
      when p.kind = 'pet' then '(mascota de ' || p.owner_first_name || ' ' || p.owner_last_name || ')'
      else p.last_name
    end,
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

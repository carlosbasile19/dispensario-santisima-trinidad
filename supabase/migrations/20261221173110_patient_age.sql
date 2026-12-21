-- Edad. Not every patient knows or brings their birth date, and the lab
-- report prints the patient's age, so the front desk now writes either the
-- birth date or the age the patient gives ("45 años", "8 meses"). The forms
-- ask for one of the two; records from before stay as they are.
--
-- · estimated_birth_date: the birth date that age implies on the day it was
--   given (that day minus 45 years). Every age is computed from it as from a
--   birth date, so "45 años" given today reads 46 a year from now.
-- · A patient keeps one or the other: a real birth date replaces the estimate.
-- · It is never a key: the PDF sent by WhatsApp opens with the birth date only
--   when it is the real one.

alter table public.patients
  add column estimated_birth_date date,
  add constraint patients_estimated_birth_date_check check (estimated_birth_date >= date '1900-01-01'),
  add constraint patients_one_birth_date check (birth_date is null or estimated_birth_date is null);

comment on column public.patients.estimated_birth_date is
  'The birth date implied by the age the patient gave (edad) when they did not give their birth date. Ages count from coalesce(birth_date, estimated_birth_date). Never a PDF key.';

grant insert (estimated_birth_date) on public.patients to authenticated;
grant update (estimated_birth_date) on public.patients to authenticated;

-- The Pacientes and Mascotas lists: as before, with the estimate for the age column.
-- A function's columns cannot change in place, so the old one steps aside
-- under another name (nothing calls it; a later migration can remove it) and
-- the new one takes its name.
alter function public.search_patients_page(text, integer, integer, text) rename to search_patients_page_before_age;
create function public.search_patients_page(
  query text default '', page_offset integer default 0, page_size integer default 51,
  patient_kind text default 'person'
)
returns table (
  id uuid, first_name text, last_name text, id_type text, id_number text,
  birth_date date, phone text, created_at timestamptz,
  kind text, sex text, species text, breed text,
  owner_first_name text, owner_last_name text, owner_id_type text, owner_id_number text,
  estimated_birth_date date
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
         p.owner_first_name, p.owner_last_name, p.owner_id_type, p.owner_id_number,
         p.estimated_birth_date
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

-- Laboratory -----------------------------------------------------------------------------------

-- As before. When the patient gave an age instead of a birth date, the copy
-- also keeps the estimate, so the validated report prints that age (copies
-- without one are unchanged).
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
    when p.estimated_birth_date is not null then jsonb_build_object('estimated_birth_date', p.estimated_birth_date)
    else '{}'::jsonb
  end || case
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

-- Reportes ------------------------------------------------------------------------------------

-- As before; a patient who gave an age instead of a birth date counts in their age band.
create or replace function public.accounting_report(from_day date, to_day date, bucket text)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  today constant date := public.clinic_today();
  result jsonb;
begin
  if not coalesce((select public.can_manage_accounting()), false) then
    raise exception 'Only administrators can read the accounting reports' using errcode = '42501';
  end if;
  if from_day is null or to_day is null or to_day < from_day or to_day - from_day > 400 then
    raise exception 'A report covers 1 to 401 days' using errcode = '22023';
  end if;
  if bucket is null or bucket not in ('day', 'week', 'month') then
    raise exception 'Unknown bucket %', bucket using errcode = '22023';
  end if;

  with
  slots as (
    select s::date as slot
    from generate_series(
      date_trunc(bucket, from_day::timestamp),
      date_trunc(bucket, to_day::timestamp),
      ('1 ' || bucket)::interval
    ) as s
  ),
  booked as (
    select a.id, a.patient_id, a.starts_on, a.status, a.source,
           date_trunc(bucket, a.starts_on::timestamp)::date as slot
    from public.appointments a
    where a.starts_on between from_day and to_day
  ),
  visits as (
    select * from booked where status not in ('cancelled', 'no_show')
  ),
  items as (
    select v.id as appointment_id, v.patient_id, v.slot, i.price_usd, i.professional_id,
           s.name as service, s.area
    from visits v
    join public.appointment_items i on i.appointment_id = v.id
    join public.services s on s.id = i.service_id
  ),
  -- Patients whose first visit ever falls in the period.
  newcomers as (
    select f.patient_id, date_trunc(bucket, f.first_on::timestamp)::date as slot
    from (
      select a.patient_id, min(a.starts_on) as first_on
      from public.appointments a
      where a.status not in ('cancelled', 'no_show')
        and a.patient_id in (select patient_id from visits)
      group by a.patient_id
    ) f
    where f.first_on between from_day and to_day
  ),
  paid as (
    select p.method, p.currency, p.amount_usd, p.amount_bs,
           date_trunc(bucket, p.paid_on::timestamp)::date as slot
    from public.payments p
    where p.paid_on between from_day and to_day and p.voided_at is null
  ),
  spent as (
    select e.supplier_id, e.currency, e.amount_usd, e.amount_bs,
           date_trunc(bucket, e.spent_on::timestamp)::date as slot
    from public.expenses e
    where e.spent_on between from_day and to_day
  ),
  people as (
    select pt.id, pt.sex,
           case when coalesce(pt.birth_date, pt.estimated_birth_date) is null then null
                else extract(year from age(least(to_day, today), coalesce(pt.birth_date, pt.estimated_birth_date)))::int end as years
    from public.patients pt
    where pt.id in (select patient_id from visits)
  )
  select jsonb_build_object(
    'series', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'slot', s.slot,
        'patients', coalesce(v.patients, 0),
        'new_patients', coalesce(n.patients, 0),
        'visits', coalesce(v.visits, 0),
        'billed_usd', coalesce(i.usd, 0),
        'collected_usd', coalesce(p.usd, 0),
        'expenses_usd', coalesce(e.usd, 0)
      ) order by s.slot), '[]'::jsonb)
      from slots s
      left join (select slot, count(distinct patient_id) as patients, count(*) as visits from visits group by slot) v using (slot)
      left join (select slot, count(*) as patients from newcomers group by slot) n using (slot)
      left join (select slot, sum(price_usd) as usd from items group by slot) i using (slot)
      left join (select slot, sum(amount_usd) as usd from paid group by slot) p using (slot)
      left join (select slot, sum(amount_usd) as usd from spent group by slot) e using (slot)
    ),
    'totals', jsonb_build_object(
      'patients', (select count(distinct patient_id) from visits),
      'new_patients', (select count(*) from newcomers),
      'visits', (select count(*) from visits),
      'attended', (select count(*) from visits where status in ('completed', 'checked_in')),
      'unmarked', (select count(*) from visits where status in ('scheduled', 'confirmed') and starts_on <= today),
      'upcoming', (select count(*) from visits where status in ('scheduled', 'confirmed') and starts_on > today),
      'cancelled', (select count(*) from booked where status = 'cancelled'),
      'no_show', (select count(*) from booked where status = 'no_show'),
      'online', (select count(*) from visits where source = 'online'),
      'billed_usd', (select coalesce(sum(price_usd), 0) from items),
      'collected_usd', (select coalesce(sum(amount_usd), 0) from paid),
      'collected_bs', (select coalesce(sum(amount_bs), 0) from paid),
      'received_usd', (select coalesce(sum(amount_usd), 0) from paid where method in ('cash_usd', 'zelle')),
      'received_bs', (select coalesce(sum(amount_bs), 0) from paid where currency = 'VES'),
      'financed_usd', (select coalesce(sum(amount_usd), 0) from paid where method = 'cashea'),
      'expenses_usd', (select coalesce(sum(amount_usd), 0) from spent),
      'expenses_bs', (select coalesce(sum(amount_bs), 0) from spent),
      'owed_usd', (
        select coalesce(sum(greatest(b.balance_usd, 0)), 0)
        from public.appointment_balances b
        where b.appointment_id in (select id from visits where starts_on <= today)
      )
    ),
    'areas', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'area', x.area, 'visits', x.visits, 'patients', x.patients, 'billed_usd', x.usd
      ) order by x.usd desc, x.visits desc), '[]'::jsonb)
      from (
        select area, count(distinct appointment_id) as visits, count(distinct patient_id) as patients, sum(price_usd) as usd
        from items group by area
      ) x
    ),
    'methods', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'method', x.method, 'payments', x.payments, 'amount_usd', x.usd, 'amount_bs', x.bs
      ) order by x.usd desc), '[]'::jsonb)
      from (
        select method, count(*) as payments, sum(amount_usd) as usd, sum(amount_bs) as bs
        from paid group by method
      ) x
    ),
    'services', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'service', x.service, 'area', x.area, 'count', x.n, 'billed_usd', x.usd
      ) order by x.n desc, x.usd desc, x.service), '[]'::jsonb)
      from (
        select service, area, count(*) as n, sum(price_usd) as usd
        from items group by service, area
        order by count(*) desc, sum(price_usd) desc, service
        limit 8
      ) x
    ),
    'professionals', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'name', x.name, 'visits', x.visits, 'patients', x.patients, 'billed_usd', x.usd
      ) order by x.usd desc, x.visits desc, x.name), '[]'::jsonb)
      from (
        select coalesce(nullif(btrim(pr.full_name), ''), pr.email, 'Sin asignar') as name,
               count(distinct i.appointment_id) as visits, count(distinct i.patient_id) as patients,
               sum(i.price_usd) as usd
        from items i
        left join public.profiles pr on pr.id = i.professional_id
        group by i.professional_id, 1
        order by sum(i.price_usd) desc, count(distinct i.appointment_id) desc
        limit 12
      ) x
    ),
    'suppliers', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'name', x.name, 'expenses', x.n, 'amount_usd', x.usd
      ) order by x.usd desc, x.name), '[]'::jsonb)
      from (
        select coalesce(su.name, 'Sin proveedor') as name, count(*) as n, sum(sp.amount_usd) as usd
        from spent sp
        left join public.suppliers su on su.id = sp.supplier_id
        group by sp.supplier_id, su.name
        order by sum(sp.amount_usd) desc
        limit 6
      ) x
    ),
    -- Distinct patients seen: by sex (F, M, not recorded) and by age band.
    'sex', (
      select jsonb_build_array(
        count(*) filter (where sex = 'F'),
        count(*) filter (where sex = 'M'),
        count(*) filter (where sex is null)
      ) from people
    ),
    'ages', (
      select jsonb_build_array(
        count(*) filter (where years between 0 and 11),
        count(*) filter (where years between 12 and 17),
        count(*) filter (where years between 18 and 29),
        count(*) filter (where years between 30 and 44),
        count(*) filter (where years between 45 and 59),
        count(*) filter (where years >= 60),
        count(*) filter (where years is null)
      ) from people
    ),
    -- Visits by weekday, Monday first.
    'weekdays', (
      select jsonb_build_array(
        count(*) filter (where extract(isodow from starts_on) = 1),
        count(*) filter (where extract(isodow from starts_on) = 2),
        count(*) filter (where extract(isodow from starts_on) = 3),
        count(*) filter (where extract(isodow from starts_on) = 4),
        count(*) filter (where extract(isodow from starts_on) = 5),
        count(*) filter (where extract(isodow from starts_on) = 6),
        count(*) filter (where extract(isodow from starts_on) = 7)
      ) from visits
    )
  )
  into result;

  return result;
end;
$$;

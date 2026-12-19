-- A weekend or holiday is charged at the highest BCV rate known for it.
--
-- Officially a day without its own fecha valor uses the last one before it.
-- The scheduled job (src/lib/bcv/sync.ts) now gives such a day a later fecha
-- valor instead when the BCV has already published it and it is higher: on
-- a Saturday, Monday's rate, out since Friday afternoon. So a day's
-- fecha_valor may now come after it, by at most 10 days (a long holiday).
-- Business days keep their own fecha valor.

alter table public.exchange_rates
  drop constraint exchange_rates_fecha_valor_not_after,
  add constraint exchange_rates_fecha_valor_near check (fecha_valor is null or fecha_valor <= rate_date + 10);

comment on column public.exchange_rates.fecha_valor is
  'The BCV fecha valor the rate belongs to: the same day on business days. On weekends and holidays, the last business day before it, or a later one already published when its rate is higher.';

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
  if valid_since is null or valid_since > rate_day + 10 then
    raise exception 'The fecha valor must be at most 10 days after the day' using errcode = '22023';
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

revoke execute on function public.record_official_rate(date, numeric, text, date) from public, anon, authenticated;
grant execute on function public.record_official_rate(date, numeric, text, date) to service_role;

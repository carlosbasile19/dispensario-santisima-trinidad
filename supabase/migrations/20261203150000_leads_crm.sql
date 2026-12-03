-- Leads CRM and ad campaigns.
--
-- · ad_campaigns: the clinic's ads (Instagram, Facebook, Google, TikTok…).
--   Each has a short code; the public form /informacion?c=<code> credits the
--   leads it brings to the campaign.
-- · ad_spend: what was spent on each campaign, day by day. Administrators only.
-- · leads: people interested in the clinic who are not patients yet. They move
--   along a pipeline (new → contacted → qualified → booked) and end as a
--   patient (won, linked to patients) or lost.
-- · lead_activities: the lead's timeline (notes, calls, stage changes).
-- · lead_messages: the WhatsApp conversation with the lead. Unlike the
--   patients' visit messages (whatsapp_messages), the text IS kept here: a
--   lead conversation is sales follow-up the front desk needs to read back.
--   Only messages to and from numbers that are leads are stored.
--
-- Front desk and administrators manage leads (can_manage_schedule). Campaign
-- money (ad_spend, campaign_report) is for administrators (can_manage_accounting).

-- Settings ------------------------------------------------------------------------

alter table public.whatsapp_settings
  add column send_lead_messages boolean not null default true,
  add column capture_whatsapp_leads boolean not null default false;

comment on column public.whatsapp_settings.send_lead_messages is
  'Send the welcome template to a lead who accepts WhatsApp, and allow messages from the lead''s page.';
comment on column public.whatsapp_settings.capture_whatsapp_leads is
  'A number that is neither a lead nor a patient and writes to the clinic becomes a new lead (source whatsapp).';

grant update (send_lead_messages, capture_whatsapp_leads) on public.whatsapp_settings to authenticated;

-- Campaigns -----------------------------------------------------------------------

create table public.ad_campaigns (
  id          uuid primary key default gen_random_uuid(),
  name        text not null constraint ad_campaigns_name_length check (char_length(btrim(name)) between 1 and 120),
  channel     text not null constraint ad_campaigns_channel
              check (channel in ('instagram', 'facebook', 'google', 'tiktok', 'whatsapp', 'referral', 'web', 'other')),
  -- The area the ad promotes, if any.
  area        public.service_area,
  status      text not null default 'active' constraint ad_campaigns_status check (status in ('active', 'paused', 'ended')),
  starts_on   date not null default ((now() at time zone 'America/Caracas')::date),
  ends_on     date,
  budget_usd  numeric(12, 2) constraint ad_campaigns_budget check (budget_usd is null or budget_usd between 0 and 10000000),
  -- What goes after ?c= in the form link of the ad.
  code        text not null constraint ad_campaigns_code_format check (code ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  notes       text constraint ad_campaigns_notes_length check (char_length(notes) <= 1000),
  created_by  uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint ad_campaigns_dates check (ends_on is null or ends_on >= starts_on)
);

create unique index ad_campaigns_code_key on public.ad_campaigns (code);
create index ad_campaigns_starts_idx on public.ad_campaigns (starts_on desc);

create trigger ad_campaigns_touch_updated_at
  before update on public.ad_campaigns
  for each row execute function public.touch_updated_at();

alter table public.ad_campaigns enable row level security;

-- The front desk picks a lead's campaign, so it reads them; only administrators change them.
create policy "ad_campaigns_select" on public.ad_campaigns
  for select to authenticated using ((select public.can_manage_schedule()));
create policy "ad_campaigns_insert_admins" on public.ad_campaigns
  for insert to authenticated with check ((select public.can_manage_accounting()));
create policy "ad_campaigns_update_admins" on public.ad_campaigns
  for update to authenticated
  using ((select public.can_manage_accounting()))
  with check ((select public.can_manage_accounting()));
create policy "ad_campaigns_delete_admins" on public.ad_campaigns
  for delete to authenticated using ((select public.can_manage_accounting()));

revoke all on public.ad_campaigns from anon, authenticated;
grant select, delete on public.ad_campaigns to authenticated;
grant insert (name, channel, area, status, starts_on, ends_on, budget_usd, code, notes) on public.ad_campaigns to authenticated;
grant update (name, channel, area, status, starts_on, ends_on, budget_usd, code, notes) on public.ad_campaigns to authenticated;

create table public.ad_spend (
  id           uuid primary key default gen_random_uuid(),
  campaign_id  uuid not null references public.ad_campaigns (id) on delete cascade,
  spent_on     date not null,
  amount_usd   numeric(12, 2) not null constraint ad_spend_amount check (amount_usd > 0 and amount_usd <= 10000000),
  note         text constraint ad_spend_note_length check (char_length(note) <= 300),
  created_by   uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now()
);

create index ad_spend_campaign_idx on public.ad_spend (campaign_id, spent_on desc);
create index ad_spend_day_idx on public.ad_spend (spent_on);

alter table public.ad_spend enable row level security;

create policy "ad_spend_select_admins" on public.ad_spend
  for select to authenticated using ((select public.can_manage_accounting()));
create policy "ad_spend_insert_admins" on public.ad_spend
  for insert to authenticated with check ((select public.can_manage_accounting()));
create policy "ad_spend_delete_admins" on public.ad_spend
  for delete to authenticated using ((select public.can_manage_accounting()));

revoke all on public.ad_spend from anon, authenticated;
grant select, delete on public.ad_spend to authenticated;
grant insert (campaign_id, spent_on, amount_usd, note) on public.ad_spend to authenticated;

-- Leads -----------------------------------------------------------------------------

create table public.leads (
  id                        uuid primary key default gen_random_uuid(),
  first_name                text not null constraint leads_first_name_length check (char_length(btrim(first_name)) between 1 and 80),
  last_name                 text constraint leads_last_name_length check (char_length(last_name) <= 80),
  phone                     text constraint leads_phone_length check (char_length(phone) <= 30),
  phone_e164                text generated always as (public.normalize_phone(phone)) stored,
  email                     text constraint leads_email_length check (char_length(email) <= 120),
  -- The area they asked about, and what they wrote.
  interest                  public.service_area,
  message                   text constraint leads_message_length check (char_length(message) <= 1000),
  source                    text not null default 'other' constraint leads_source
                            check (source in ('instagram', 'facebook', 'google', 'tiktok', 'whatsapp', 'referral', 'web', 'walk_in', 'phone', 'other')),
  campaign_id               uuid references public.ad_campaigns (id) on delete set null,
  stage                     text not null default 'new' constraint leads_stage
                            check (stage in ('new', 'contacted', 'qualified', 'booked', 'won', 'lost')),
  lost_reason               text constraint leads_lost_reason_length check (char_length(lost_reason) <= 300),
  owner_id                  uuid references public.profiles (id) on delete set null,
  follow_up_on              date,
  -- WhatsApp: true accepted, false declined or opted out, null never asked.
  whatsapp_consent          boolean,
  whatsapp_consent_at       timestamptz,
  whatsapp_conversation_id  text constraint leads_conversation_length check (char_length(whatsapp_conversation_id) <= 100),
  -- The lead's last WhatsApp message: free text can be sent for 24 hours after it.
  last_inbound_at           timestamptz,
  last_activity_at          timestamptz not null default now(),
  -- Set when the lead becomes a patient (convert_lead, or registering a patient with the same mobile).
  patient_id                uuid references public.patients (id) on delete set null,
  converted_at              timestamptz,
  created_by                uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  constraint leads_won_is_converted check (stage <> 'won' or converted_at is not null)
);

comment on table public.leads is 'People interested in the clinic who are not patients yet, and the ad that brought them.';

-- One open lead per mobile number, so a WhatsApp message finds its lead.
create unique index leads_open_phone_key on public.leads (phone_e164)
  where phone_e164 is not null and patient_id is null and stage <> 'lost';
create index leads_phone_idx on public.leads (phone_e164, created_at desc) where phone_e164 is not null;
create index leads_stage_idx on public.leads (stage, last_activity_at desc);
create index leads_created_idx on public.leads (created_at desc);
create index leads_campaign_idx on public.leads (campaign_id) where campaign_id is not null;
create index leads_patient_idx on public.leads (patient_id) where patient_id is not null;
create index leads_owner_idx on public.leads (owner_id) where owner_id is not null;

create trigger leads_touch_updated_at
  before update on public.leads
  for each row execute function public.touch_updated_at();

-- Stamps consent changes and activity, and keeps a converted lead a patient.
create or replace function public.leads_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.whatsapp_consent_at := case when new.whatsapp_consent is null then null else now() end;
    new.last_activity_at := now();
    return new;
  end if;

  if new.whatsapp_consent is distinct from old.whatsapp_consent then
    new.whatsapp_consent_at := case when new.whatsapp_consent is null then null else now() end;
  else
    new.whatsapp_consent_at := old.whatsapp_consent_at;
  end if;

  if old.converted_at is not null and new.stage <> 'won' then
    raise exception 'A lead that became a patient stays won' using errcode = '23514', hint = 'lead_converted';
  end if;
  if new.stage <> 'lost' then
    new.lost_reason := null;
  end if;
  if new.stage is distinct from old.stage then
    new.last_activity_at := now();
  end if;
  return new;
end;
$$;

revoke execute on function public.leads_before_write() from public, anon, authenticated;

create trigger leads_before_write
  before insert or update on public.leads
  for each row execute function public.leads_before_write();

alter table public.leads enable row level security;

create policy "leads_select" on public.leads
  for select to authenticated using ((select public.can_manage_schedule()));
create policy "leads_insert" on public.leads
  for insert to authenticated with check ((select public.can_manage_schedule()));
create policy "leads_update" on public.leads
  for update to authenticated
  using ((select public.can_manage_schedule()))
  with check ((select public.can_manage_schedule()));
create policy "leads_delete_admins" on public.leads
  for delete to authenticated using ((select public.can_manage_accounting()));

revoke all on public.leads from anon, authenticated;
grant select, delete on public.leads to authenticated;
grant insert (first_name, last_name, phone, email, interest, message, source, campaign_id, stage, lost_reason, owner_id, follow_up_on, whatsapp_consent)
  on public.leads to authenticated;
grant update (first_name, last_name, phone, email, interest, message, source, campaign_id, stage, lost_reason, owner_id, follow_up_on, whatsapp_consent)
  on public.leads to authenticated;

-- Timeline ---------------------------------------------------------------------------

create table public.lead_activities (
  id          uuid primary key default gen_random_uuid(),
  lead_id     uuid not null references public.leads (id) on delete cascade,
  kind        text not null constraint lead_activities_kind
              check (kind in ('created', 'note', 'call', 'stage', 'converted', 'consent', 'form')),
  body        text constraint lead_activities_body_length check (char_length(body) <= 2000),
  from_stage  text,
  to_stage    text,
  author_id   uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now()
);

create index lead_activities_lead_idx on public.lead_activities (lead_id, created_at desc);

alter table public.lead_activities enable row level security;

create policy "lead_activities_select" on public.lead_activities
  for select to authenticated using ((select public.can_manage_schedule()));
-- Members write notes and calls; everything else comes from the triggers and functions.
create policy "lead_activities_insert_notes" on public.lead_activities
  for insert to authenticated
  with check ((select public.can_manage_schedule()) and kind in ('note', 'call') and author_id = (select auth.uid()));

revoke all on public.lead_activities from anon, authenticated;
grant select on public.lead_activities to authenticated;
grant insert (lead_id, kind, body) on public.lead_activities to authenticated;

-- Logs a new lead and every stage change, with who made it.
create or replace function public.leads_log_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.lead_activities (lead_id, kind, to_stage, author_id)
    values (new.id, 'created', new.stage, auth.uid());
  elsif new.stage is distinct from old.stage and not (new.stage = 'won' and old.converted_at is null and new.converted_at is not null) then
    -- A conversion logs its own 'converted' entry.
    insert into public.lead_activities (lead_id, kind, from_stage, to_stage, body, author_id)
    values (new.id, 'stage', old.stage, new.stage, case when new.stage = 'lost' then new.lost_reason end, auth.uid());
  end if;
  if tg_op = 'UPDATE' and new.whatsapp_consent is distinct from old.whatsapp_consent then
    insert into public.lead_activities (lead_id, kind, body, author_id)
    values (new.id, 'consent',
            case when new.whatsapp_consent then 'Acepta mensajes por WhatsApp'
                 when new.whatsapp_consent = false then 'No acepta mensajes por WhatsApp'
                 else 'Consentimiento de WhatsApp sin indicar' end,
            auth.uid());
  end if;
  return null;
end;
$$;

revoke execute on function public.leads_log_activity() from public, anon, authenticated;

create trigger leads_log_activity
  after insert or update of stage, whatsapp_consent on public.leads
  for each row execute function public.leads_log_activity();

-- Notes and calls count as activity.
create or replace function public.lead_activities_touch_lead()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind in ('note', 'call') then
    update public.leads set last_activity_at = now() where id = new.lead_id;
  end if;
  return null;
end;
$$;

revoke execute on function public.lead_activities_touch_lead() from public, anon, authenticated;

create trigger lead_activities_touch_lead
  after insert on public.lead_activities
  for each row execute function public.lead_activities_touch_lead();

-- WhatsApp conversation ------------------------------------------------------------------

create table public.lead_messages (
  id               uuid primary key default gen_random_uuid(),
  lead_id          uuid not null references public.leads (id) on delete cascade,
  direction        text not null constraint lead_messages_direction check (direction in ('in', 'out')),
  body             text not null constraint lead_messages_body_length check (char_length(body) between 1 and 4096),
  -- Set when the message was a template (outgoing outside the 24-hour window).
  template_name    text constraint lead_messages_template_length check (char_length(template_name) <= 512),
  -- Outgoing: pending → sending → sent → delivered → read, or failed. Incoming: received.
  status           text not null default 'pending' constraint lead_messages_status
                   check (status in ('pending', 'sending', 'sent', 'delivered', 'read', 'failed', 'received')),
  wamid            text constraint lead_messages_wamid_length check (char_length(wamid) <= 200),
  conversation_id  text constraint lead_messages_conversation_length check (char_length(conversation_id) <= 100),
  error_code       text constraint lead_messages_error_code_length check (char_length(error_code) <= 40),
  error            text constraint lead_messages_error_length check (char_length(error) <= 500),
  sent_by          uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  sent_at          timestamptz,
  delivered_at     timestamptz,
  read_at          timestamptz,
  failed_at        timestamptz
);

create unique index lead_messages_wamid_key on public.lead_messages (wamid) where wamid is not null;
create index lead_messages_lead_idx on public.lead_messages (lead_id, created_at);

alter table public.lead_messages enable row level security;

create policy "lead_messages_select" on public.lead_messages
  for select to authenticated using ((select public.can_manage_schedule()));

revoke all on public.lead_messages from anon, authenticated;
grant select on public.lead_messages to authenticated;

-- Delivery status from the webhook, like whatsapp_record_status. Answers the message id, or null.
create or replace function public.lead_message_record_status(
  ref text,
  new_status text,
  status_at timestamptz,
  code text default null,
  detail text default null
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  target uuid;
  new_rank integer := case new_status when 'sent' then 2 when 'delivered' then 3 when 'read' then 4 end;
  stamp timestamptz := coalesce(status_at, now());
begin
  if coalesce(ref, '') = '' or (new_rank is null and new_status <> 'failed') then
    return null;
  end if;

  update public.lead_messages m
  set
    status = case
      when new_status = 'failed' then 'failed'
      when (case m.status when 'pending' then 0 when 'sending' then 1 when 'sent' then 2
                          when 'delivered' then 3 when 'read' then 4 else -1 end) < new_rank then new_status
      else m.status
    end,
    sent_at = case when new_status in ('sent', 'delivered', 'read') then coalesce(m.sent_at, stamp) else m.sent_at end,
    delivered_at = case when new_status in ('delivered', 'read') then coalesce(m.delivered_at, stamp) else m.delivered_at end,
    read_at = case when new_status = 'read' then coalesce(m.read_at, stamp) else m.read_at end,
    failed_at = case when new_status = 'failed' then coalesce(m.failed_at, stamp) else m.failed_at end,
    error_code = case when new_status = 'failed' then left(code, 40) else m.error_code end,
    error = case when new_status = 'failed' then left(detail, 500) else m.error end
  where m.wamid = ref and m.direction = 'out'
  returning m.id into target;
  return target;
end;
$$;

-- An incoming WhatsApp message. Kept only when the number is a lead's (the
-- open one first, else the latest), or, with capture_whatsapp_leads on, when
-- the number is nobody's yet: then it becomes a new lead. A message from a
-- patient who never was a lead is not kept. "BAJA" or "STOP" withdraws the
-- consent. Answers { lead, created } or null.
create or replace function public.lead_receive_message(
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
  if mobile is null or text_in = '' then
    return null;
  end if;

  select l.id into target
  from public.leads l
  where l.phone_e164 = mobile
  order by (l.patient_id is null and l.stage <> 'lost') desc, l.created_at desc
  limit 1;

  if target is null then
    if not coalesce((select s.capture_whatsapp_leads from public.whatsapp_settings s where s.id), false)
       or exists (select 1 from public.patients p where p.phone_e164 = mobile)
       or exists (select 1 from public.whatsapp_doctor_phones d where d.phone = mobile) then
      return null;
    end if;
    name := nullif(left(regexp_replace(btrim(coalesce(profile_name, '')), '\s+', ' ', 'g'), 80), '');
    insert into public.leads (first_name, phone, source, whatsapp_consent, message)
    values (coalesce(name, 'Contacto de WhatsApp'), mobile, 'whatsapp', true, left(text_in, 1000))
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

-- Public form -----------------------------------------------------------------------------

create table public.lead_capture_attempts (
  id           bigint generated always as identity primary key,
  client_hash  text constraint lead_capture_attempts_client_length check (char_length(client_hash) <= 128),
  created_at   timestamptz not null default now()
);

create index lead_capture_attempts_client_idx on public.lead_capture_attempts (client_hash, created_at);
create index lead_capture_attempts_created_idx on public.lead_capture_attempts (created_at);

alter table public.lead_capture_attempts enable row level security;
revoke all on public.lead_capture_attempts from anon, authenticated;

-- The form /informacion (service role only, called by its Server Action). A
-- mobile number is required. The same number with an open lead updates that
-- lead instead of opening another. The campaign comes from the link's code;
-- without one, the utm_source names the channel. Answers
-- { status, lead, welcome }: welcome is true when the lead accepts WhatsApp
-- and no message went out to them in the last day.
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
  client text default null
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

  select c.id, c.channel into campaign
  from public.ad_campaigns c
  where c.code = lower(btrim(coalesce(campaign_code, '')));

  channel := coalesce(campaign.channel, case lower(btrim(coalesce(utm_source, '')))
    when 'instagram' then 'instagram' when 'ig' then 'instagram'
    when 'facebook' then 'facebook' when 'fb' then 'facebook' when 'meta' then 'facebook'
    when 'google' then 'google' when 'tiktok' then 'tiktok'
    when 'whatsapp' then 'whatsapp' when 'wa' then 'whatsapp'
    else 'web' end);

  perform pg_advisory_xact_lock(hashtextextended('capture_lead:' || mobile, 0));

  select l.id into target
  from public.leads l
  where l.phone_e164 = mobile and l.patient_id is null and l.stage <> 'lost';

  if target is null then
    insert into public.leads (first_name, last_name, phone, email, interest, message, source, campaign_id, whatsapp_consent)
    values (given_first, given_last, mobile, given_email, given_area, given_message, channel, campaign.id,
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
    'welcome', consent and not exists (
      select 1 from public.lead_messages m
      where m.lead_id = target and m.direction = 'out' and m.created_at > now() - interval '1 day'
    )
  );
end;
$$;

-- Conversion -------------------------------------------------------------------------------

-- Turns a lead into a patient: links them, marks the lead won and carries a
-- WhatsApp yes over to a patient who was never asked. Front desk and
-- administrators. Answers 'converted', 'already' or raises.
create or replace function public.convert_lead(lead uuid, patient uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.leads%rowtype;
begin
  if not (select public.can_manage_schedule()) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select * into l from public.leads where id = lead for update;
  if not found or not exists (select 1 from public.patients p where p.id = patient) then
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

revoke execute on function public.convert_lead(uuid, uuid) from public, anon;
grant execute on function public.convert_lead(uuid, uuid) to authenticated, service_role;

-- A patient registered (at the desk or booking online) with the mobile of a
-- lead not converted yet is that lead: link them, so the ad gets the credit.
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
  where phone_e164 = new.phone_e164 and patient_id is null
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

revoke execute on function public.patients_link_lead() from public, anon, authenticated;

create trigger patients_link_lead
  after insert on public.patients
  for each row execute function public.patients_link_lead();

-- Campaign report ----------------------------------------------------------------------------

-- Administrators: for the leads that arrived between two days (clinic time),
-- per campaign and per source: leads, those that booked or became patients,
-- the spend of the period and what the converted patients have paid since
-- they converted. Answers { campaigns: [...], sources: [...], totals: {...} }.
create or replace function public.campaign_report(from_day date, to_day date)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  result jsonb;
begin
  if not (select public.can_manage_accounting()) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if from_day is null or to_day is null or to_day < from_day or to_day - from_day > 800 then
    raise exception 'Invalid period' using errcode = '22023';
  end if;

  with cohort as (
    select l.id, l.campaign_id, l.source, l.stage, l.patient_id, l.converted_at
    from public.leads l
    where (l.created_at at time zone 'America/Caracas')::date between from_day and to_day
  ),
  revenue as (
    select c.id, coalesce(sum(p.amount_usd), 0) as usd
    from cohort c
    join public.appointments a on a.patient_id = c.patient_id
    join public.payments p on p.appointment_id = a.id
    where c.patient_id is not null
      and p.voided_at is null
      and p.paid_on >= (c.converted_at at time zone 'America/Caracas')::date
    group by c.id
  ),
  per_lead as (
    select c.*, coalesce(r.usd, 0) as revenue_usd
    from cohort c left join revenue r on r.id = c.id
  ),
  spend as (
    select s.campaign_id, sum(s.amount_usd) as usd
    from public.ad_spend s
    where s.spent_on between from_day and to_day
    group by s.campaign_id
  ),
  campaigns as (
    select
      k.id, k.name, k.channel, k.status, k.code, k.area, k.budget_usd, k.starts_on, k.ends_on,
      coalesce(sp.usd, 0) as spend_usd,
      count(pl.id) as leads,
      count(pl.id) filter (where pl.stage in ('booked', 'won')) as booked,
      count(pl.id) filter (where pl.patient_id is not null) as patients,
      coalesce(sum(pl.revenue_usd), 0) as revenue_usd
    from public.ad_campaigns k
    left join per_lead pl on pl.campaign_id = k.id
    left join spend sp on sp.campaign_id = k.id
    where (k.starts_on <= to_day and (k.ends_on is null or k.ends_on >= from_day)) or pl.id is not null or sp.usd is not null
    group by k.id, sp.usd
  ),
  sources as (
    select
      pl.source,
      count(*) as leads,
      count(*) filter (where pl.stage in ('booked', 'won')) as booked,
      count(*) filter (where pl.patient_id is not null) as patients,
      coalesce(sum(pl.revenue_usd), 0) as revenue_usd
    from per_lead pl
    group by pl.source
  )
  select jsonb_build_object(
    'campaigns', coalesce((select jsonb_agg(to_jsonb(c) order by c.spend_usd desc, c.leads desc, c.name) from campaigns c), '[]'::jsonb),
    'sources', coalesce((select jsonb_agg(to_jsonb(s) order by s.leads desc, s.source) from sources s), '[]'::jsonb),
    'totals', jsonb_build_object(
      'spend_usd', coalesce((select sum(s.amount_usd) from public.ad_spend s where s.spent_on between from_day and to_day), 0),
      'leads', (select count(*) from per_lead),
      'booked', (select count(*) from per_lead where stage in ('booked', 'won')),
      'patients', (select count(*) from per_lead where patient_id is not null),
      'revenue_usd', coalesce((select sum(revenue_usd) from per_lead), 0),
      'campaign_leads', (select count(*) from per_lead where campaign_id is not null)
    )
  ) into result;
  return result;
end;
$$;

revoke execute on function public.campaign_report(date, date) from public, anon;
grant execute on function public.campaign_report(date, date) to authenticated;

-- Service role only ---------------------------------------------------------------------------

revoke execute on function public.lead_message_record_status(text, text, timestamptz, text, text) from public, anon, authenticated;
revoke execute on function public.lead_receive_message(text, text, text, text, text, timestamptz) from public, anon, authenticated;
revoke execute on function public.capture_lead(text, text, text, text, text, text, text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.lead_message_record_status(text, text, timestamptz, text, text) to service_role;
grant execute on function public.lead_receive_message(text, text, text, text, text, timestamptz) to service_role;
grant execute on function public.capture_lead(text, text, text, text, text, text, text, text, boolean, text) to service_role;

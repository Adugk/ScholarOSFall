
create schema if not exists desk;
revoke all on schema desk from anon, authenticated;

create table desk.config (key text primary key, value text not null);
create table desk.accounts (
  id uuid primary key default gen_random_uuid(),
  sync_code text unique not null check (length(sync_code) >= 20),
  state jsonb,
  state_updated_at timestamptz,
  d2l_feed_url text,
  d2l_last_sync timestamptz,
  d2l_last_error text,
  d2l_item_count int default 0,
  created_at timestamptz default now()
);
create table desk.inbox (
  id bigserial primary key,
  account_id uuid not null references desk.accounts(id) on delete cascade,
  kind text not null check (kind in ('task','note','deck','quiz')),
  source text not null default 'study_room',
  external_id text,
  course_code text,
  title text,
  payload jsonb not null default '{}',
  created_at timestamptz default now(),
  delivered_at timestamptz
);
create unique index inbox_dedupe on desk.inbox(account_id, source, external_id) where external_id is not null;
create index inbox_pending on desk.inbox(account_id) where delivered_at is null;
create table desk.d2l_items (
  account_id uuid not null references desk.accounts(id) on delete cascade,
  uid text not null,
  title text, course_code text, kind text,
  starts_at timestamptz, due_at timestamptz,
  url text, location text,
  first_seen timestamptz default now(), last_seen timestamptz default now(),
  primary key (account_id, uid)
);
create table desk.push_subscriptions (
  id bigserial primary key,
  account_id uuid not null references desk.accounts(id) on delete cascade,
  endpoint text unique not null, p256dh text not null, auth text not null,
  device_label text, created_at timestamptz default now(),
  last_ok timestamptz, fail_count int default 0
);
create table desk.push_log (
  account_id uuid not null references desk.accounts(id) on delete cascade,
  key text not null, sent_at timestamptz default now(),
  primary key (account_id, key)
);
alter table desk.config enable row level security;
alter table desk.accounts enable row level security;
alter table desk.inbox enable row level security;
alter table desk.d2l_items enable row level security;
alter table desk.push_subscriptions enable row level security;
alter table desk.push_log enable row level security;

insert into desk.config values
  ('cron_secret', encode(extensions.gen_random_bytes(24), 'hex')),
  ('vapid_subject', 'mailto:desk-notifications@users.noreply.github.com');

-- ---------- helpers ----------
create or replace function desk._acct(p_code text) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from desk.accounts where sync_code = p_code
$$;

-- ---------- RPCs the Desk app calls (anon key + sync code) ----------
create or replace function public.desk_register(p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_code is null or length(p_code) < 20 then raise exception 'sync code too short'; end if;
  -- Single-owner cloud: the first code claims it; other codes can't create accounts.
  if exists (select 1 from desk.accounts where sync_code <> p_code) then
    raise exception 'This Desk cloud already belongs to another sync code. Use the code from your other device.';
  end if;
  insert into desk.accounts(sync_code) values (p_code) on conflict (sync_code) do nothing;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.desk_pull(p_code text) returns jsonb
language sql security definer set search_path = '' as $$
  select jsonb_build_object('state', state, 'updated_at', state_updated_at)
  from desk.accounts where sync_code = p_code
$$;

create or replace function public.desk_push(p_code text, p_state jsonb) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare t timestamptz := now();
begin
  update desk.accounts set state = p_state, state_updated_at = t where sync_code = p_code;
  if not found then raise exception 'unknown sync code'; end if;
  return t;
end $$;

create or replace function public.desk_inbox(p_code text) returns setof jsonb
language sql security definer set search_path = '' as $$
  select jsonb_build_object('id', i.id, 'kind', i.kind, 'source', i.source, 'external_id', i.external_id,
    'course_code', i.course_code, 'title', i.title, 'payload', i.payload, 'created_at', i.created_at)
  from desk.inbox i join desk.accounts a on a.id = i.account_id
  where a.sync_code = p_code and i.delivered_at is null
  order by i.id limit 500
$$;

create or replace function public.desk_inbox_ack(p_code text, p_ids bigint[]) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update desk.inbox set delivered_at = now()
  where id = any(p_ids) and account_id = desk._acct(p_code) and delivered_at is null;
  get diagnostics n = row_count; return n;
end $$;

create or replace function public.desk_set_d2l(p_code text, p_url text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare host text;
begin
  if p_url is null or p_url = '' then
    update desk.accounts set d2l_feed_url = null, d2l_last_error = null where sync_code = p_code;
    return jsonb_build_object('ok', true, 'connected', false);
  end if;
  host := lower(substring(p_url from '^https://([^/:?#]+)'));
  if host is null or not (host like '%.desire2learn.com' or host like '%.brightspace.com' or host = 'dcconnect.durhamcollege.ca') then
    raise exception 'That does not look like a D2L calendar link (it should start with https://durhamcollege.desire2learn.com/...)';
  end if;
  update desk.accounts set d2l_feed_url = p_url, d2l_last_error = null, d2l_last_sync = null where sync_code = p_code;
  if not found then raise exception 'unknown sync code'; end if;
  return jsonb_build_object('ok', true, 'connected', true);
end $$;

create or replace function public.desk_status(p_code text) returns jsonb
language sql security definer set search_path = '' as $$
  select jsonb_build_object(
    'd2l_connected', a.d2l_feed_url is not null,
    'd2l_last_sync', a.d2l_last_sync, 'd2l_last_error', a.d2l_last_error, 'd2l_items', a.d2l_item_count,
    'push_devices', (select count(*) from desk.push_subscriptions s where s.account_id = a.id),
    'vapid_public', (select value from desk.config where key = 'vapid_public'))
  from desk.accounts a where a.sync_code = p_code
$$;

create or replace function public.desk_subscribe(p_code text, p_endpoint text, p_p256dh text, p_auth text, p_label text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare acct uuid := desk._acct(p_code);
begin
  if acct is null then raise exception 'unknown sync code'; end if;
  if p_endpoint !~ '^https://' then raise exception 'bad endpoint'; end if;
  insert into desk.push_subscriptions(account_id, endpoint, p256dh, auth, device_label)
  values (acct, p_endpoint, p_p256dh, p_auth, left(p_label, 80))
  on conflict (endpoint) do update set account_id = excluded.account_id, p256dh = excluded.p256dh,
    auth = excluded.auth, device_label = excluded.device_label, fail_count = 0;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.desk_unsubscribe(p_code text, p_endpoint text) returns jsonb
language sql security definer set search_path = '' as $$
  delete from desk.push_subscriptions where endpoint = p_endpoint and account_id = desk._acct(p_code)
  returning jsonb_build_object('ok', true)
$$;

-- ---------- Study Room -> Desk (NOT callable by the app; used from Claude via the Supabase connector) ----------
create or replace function public.add_to_desk(p_kind text, p_course_code text, p_title text, p_payload jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare acct uuid; n int; new_id bigint;
begin
  select count(*) into n from desk.accounts;
  if n = 0 then raise exception 'Desk is not connected to the cloud yet: open Desk > Settings > Cloud & sync first'; end if;
  if n > 1 then raise exception 'More than one Desk account exists; insert into desk.inbox with an explicit account_id'; end if;
  select id into acct from desk.accounts limit 1;
  insert into desk.inbox(account_id, kind, source, external_id, course_code, title, payload)
  values (acct, p_kind, 'study_room', 'sr-' || gen_random_uuid(), p_course_code, p_title, coalesce(p_payload, '{}'))
  returning id into new_id;
  return new_id;
end $$;

revoke all on all functions in schema desk from public, anon, authenticated;
revoke execute on function public.add_to_desk(text, text, text, jsonb) from public, anon, authenticated;
do $$ declare f text; begin
  foreach f in array array['desk_register(text)','desk_pull(text)','desk_push(text,jsonb)','desk_inbox(text)',
    'desk_inbox_ack(text,bigint[])','desk_set_d2l(text,text)','desk_status(text)',
    'desk_subscribe(text,text,text,text,text)','desk_unsubscribe(text,text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;

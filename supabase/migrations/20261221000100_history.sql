-- This project exposes only public. Internal functions require an explicit caller.
create schema private;
revoke all on schema private from public, anon, authenticated;
revoke create on schema public from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from public, anon, authenticated, service_role;
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon, authenticated, service_role;

create function private.valid_zone(zone text) returns boolean
language sql stable set search_path = '' as $$
  select exists(select from pg_timezone_names where name = zone
    and (zone = 'UTC' or zone ~ '^[A-Za-z]+/[A-Za-z0-9_+/-]+$')
    and zone !~ '^(posix|right)/');
$$;

create table public.profiles (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  timezone text not null check (private.valid_zone(timezone))
);
alter table public.profiles enable row level security;
create policy own_profile on public.profiles to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert(timezone), update(timezone) on public.profiles to authenticated;

create function private.plain_text(value text, lo integer, hi integer) returns boolean
language sql immutable set search_path = '' as $$
  select value is not null and char_length(regexp_replace(value, '^\s+|\s+$', '', 'g')) between lo and hi
    and char_length(value) <= hi and value !~* '(https?://|data:|blob:|www\.|<img[ >])';
$$;

create function private.valid_items(items jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare item jsonb; kcal numeric;
begin
  if jsonb_typeof(items) is distinct from 'array' then return false; end if;
  if jsonb_array_length(items) not between 1 and 50 then return false; end if;
  for item in select * from jsonb_array_elements(items) loop
    if jsonb_typeof(item) <> 'object'
      or item - array['food','portion','kcal'] <> '{}'
      or jsonb_typeof(item->'food') is distinct from 'string'
      or jsonb_typeof(item->'portion') is distinct from 'string'
      or jsonb_typeof(item->'kcal') is distinct from 'number'
      or not private.plain_text(item->>'food', 1, 200)
      or not private.plain_text(item->>'portion', 1, 200)
    then return false; end if;
    kcal := (item->>'kcal')::numeric;
    if kcal not between 0 and 100000 or round(kcal, 3) <> kcal then return false; end if;
  end loop;
  return true;
end;
$$;

create function private.estimate(items jsonb) returns numeric
language sql immutable set search_path = '' as $$
  select sum((item->>'kcal')::numeric) from jsonb_array_elements(items) item;
$$;

create table public.meals (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  label text not null check (private.plain_text(label, 1, 200)),
  occurred_at timestamptz not null check (isfinite(occurred_at)),
  notes text not null default '' check (private.plain_text(notes, 0, 2000)),
  items jsonb not null check (private.valid_items(items)),
  total_kcal numeric generated always as (private.estimate(items)) stored,
  revision int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index meals_by_time on public.meals(owner_id, occurred_at, id);
alter table public.meals enable row level security;
create policy own_meals on public.meals to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
grant select, delete, insert(label, occurred_at, notes, items), update(label, occurred_at, notes, items)
  on public.meals to authenticated;
grant execute on all functions in schema private to authenticated;

create function private.bump_revision() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.owner_id <> old.owner_id then raise exception 'Owner is immutable'; end if;
  new.updated_at := clock_timestamp();
  new.revision := old.revision + 1;
  return new;
end;
$$;
create trigger revision before update on public.meals
  for each row execute function private.bump_revision();

-- A single snapshot supplies both the complete aggregates and the keyset page.
-- A changing version tells callers never to append rows from a different snapshot.
create function private.period(person uuid, ending date, span int, cursor_time timestamptz, cursor_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  with profile as (
    select timezone as zone from public.profiles where user_id = person
  ), dates as (
    select ending - n as day, zone from profile cross join generate_series(0, span-1) n
  ), selected as materialized (
    select m.*, (occurred_at at time zone zone)::date as day
    from public.meals m cross join profile
    where owner_id = person
      and occurred_at >= ((ending - (span-1))::timestamp at time zone zone)
      and occurred_at < ((ending + 1)::timestamp at time zone zone)
  ), daily as (
    select d.day, sum(total_kcal) as total_kcal, count(id) as count
    from dates d left join selected using(day) group by d.day
  ), page as (
    select * from selected
    where cursor_time is null or
      case when span = 1 then (occurred_at, id) > (cursor_time, cursor_id)
           else (occurred_at, id) < (cursor_time, cursor_id) end
    order by case when span = 1 then occurred_at end, case when span = 1 then id end,
             occurred_at desc, id desc limit 21
  )
  select jsonb_build_object(
    'timezone',zone, 'total_kcal',(select sum(total_kcal) from daily),
    'days',(select jsonb_agg(d order by day) from daily d),
    'version',(select md5(zone || coalesce(string_agg(id::text || revision, ',' order by id),'')) from selected),
    'meals',coalesce((select jsonb_agg(to_jsonb(p) - 'owner_id') from (select * from page limit 20) p),'[]'),
    'has_more',(select count(*) > 20 from page)
  ) from profile;
$$;
create function public.history(ending date, week boolean, cursor_time timestamptz default null, cursor_id uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.period(auth.uid(), ending, case when week then 7 else 1 end, cursor_time, cursor_id);
$$;
revoke all on function public.history from public, anon, authenticated, service_role;
grant execute on function public.history to authenticated;

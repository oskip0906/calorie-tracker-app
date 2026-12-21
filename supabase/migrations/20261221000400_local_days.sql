create or replace function private.period(person uuid, ending date, span int, cursor_time timestamptz, cursor_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  with profile as (
    select timezone as zone from public.profiles where user_id = person
  ), dates as (
    select ending - n as day, zone from profile cross join generate_series(0, span-1) n
  ), candidates as (
    -- Pad the UTC range by a day on both sides for all zone offsets.
    -- This keeps the owner/time index usable even when local midnight repeats.
    select m.*, (occurred_at at time zone zone)::date as day
    from public.meals m cross join profile
    where owner_id = person
      and occurred_at >= ((ending - span)::timestamp at time zone 'UTC')
      and occurred_at < ((ending + 2)::timestamp at time zone 'UTC')
  ), selected as materialized (
    select * from candidates where day between ending - (span-1) and ending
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

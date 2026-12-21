create table public.agent_grants (
  request_code text primary key default upper(substr(replace(gen_random_uuid()::text,'-',''),1,12)),
  client_name text not null check (private.plain_text(client_name,1,200)),
  token_hash bytea unique not null,
  owner_id uuid references auth.users on delete cascade,
  requested_at timestamptz not null default clock_timestamp(),
  approved_at timestamptz,
  expires_at timestamptz not null default clock_timestamp() + interval '5 minutes',
  canceled_at timestamptz,
  revoked_at timestamptz
);
create index grants_by_owner on public.agent_grants(owner_id);
alter table public.agent_grants enable row level security;
create policy own_grants on public.agent_grants for select to authenticated
  using (owner_id = (select auth.uid()));
grant select(request_code,client_name,approved_at,expires_at,revoked_at)
  on public.agent_grants to authenticated;

-- No meal foreign key. A receipt survives deletion and never contains meal content.
create table public.agent_operations (
  owner_id uuid references auth.users on delete cascade,
  operation_id uuid,
  payload_hash bytea not null,
  meal_id uuid not null default gen_random_uuid(),
  saved_at timestamptz not null default clock_timestamp(),
  primary key (owner_id,operation_id)
);
alter table public.agent_operations enable row level security;

create function public.agent_request_access(client_name text, token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare g public.agent_grants;
begin
  if token is null or token !~ '^[0-9a-f]{64}$' then raise exception 'Invalid access request'; end if;
  insert into public.agent_grants(client_name,token_hash)
    values(btrim(client_name),sha256(convert_to(token,'UTF8'))) returning * into g;
  return jsonb_build_object('request_code',g.request_code,'expires_at',g.expires_at);
end;
$$;

-- Looking up a complete code discloses only a pending request. One decision consumes it.
create function public.connection_request(code text, decision text default 'review')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare g public.agent_grants; person uuid := auth.uid();
begin
  select * into g from public.agent_grants where request_code = code for update;
  if person is null or not found or g.owner_id is not null or g.canceled_at is not null
     or g.expires_at <= clock_timestamp() then raise exception 'Request unavailable'; end if;
  if decision = 'approve' then
    update public.agent_grants set owner_id = person, approved_at = clock_timestamp(),
      expires_at = clock_timestamp() + interval '24 hours'
      where request_code = code returning * into g;
  elsif decision = 'cancel' then
    update public.agent_grants set canceled_at = clock_timestamp() where request_code = code;
  elsif decision is distinct from 'review' then raise exception 'Invalid decision';
  end if;
  return jsonb_build_object('request_code',g.request_code,'client_name',g.client_name,'expires_at',g.expires_at);
end;
$$;
create function public.revoke_access(code text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.agent_grants set revoked_at = coalesce(revoked_at,clock_timestamp())
    where owner_id = auth.uid() and request_code = code;
  return found;
end;
$$;

-- Keep the share lock until the RPC transaction ends, including receipt and meal writes.
create function private.admit(token text)
returns public.agent_grants language plpgsql security definer set search_path = '' as $$
declare g public.agent_grants;
begin
  select * into g from public.agent_grants
    where token_hash = sha256(convert_to(token,'UTF8')) for share;
  if not found or g.revoked_at is not null or g.canceled_at is not null or g.expires_at <= clock_timestamp()
    then raise exception 'Access unavailable'; end if;
  return g;
end;
$$;

create function private.authorize_agent(token text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare g public.agent_grants := private.admit(token);
begin
  if g.approved_at is null or g.owner_id is null then raise exception 'Approval required'; end if;
  return g.owner_id;
end;
$$;

create function public.agent_status(token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare g public.agent_grants := private.admit(token);
begin
  if g.approved_at is null then return jsonb_build_object('status','pending','expires_at',g.expires_at); end if;
  return jsonb_build_object('status','connected','expires_at',g.expires_at,
    'timezone',(select timezone from public.profiles where user_id = g.owner_id));
end;
$$;

create function public.agent_history(token text, ending date, week boolean,
  cursor_time timestamptz default null, cursor_id uuid default null)
returns jsonb language sql security definer set search_path = '' as $$
  select private.period(private.authorize_agent(token),ending,case when week then 7 else 1 end,cursor_time,cursor_id);
$$;

create function private.receipt(person uuid, op uuid)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce((select jsonb_build_object('status','saved','operation_id',operation_id,
    'meal_id',meal_id,'saved_at',saved_at) from public.agent_operations
    where owner_id = person and operation_id = op), jsonb_build_object('status','unknown','operation_id',op));
$$;
create function public.agent_operation_status(token text, operation_id uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select private.receipt(private.authorize_agent(token),operation_id);
$$;

create function public.agent_save(token text, operation_id uuid, meal jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  person uuid := private.authorize_agent(token);
  op uuid := operation_id;
  fingerprint bytea := sha256(convert_to(meal::text,'UTF8'));
  new_id uuid;
begin
  if jsonb_typeof(meal) is distinct from 'object'
    or meal - array['label','occurred_at','notes','items'] <> '{}'
    or jsonb_typeof(meal->'label') is distinct from 'string'
    or (meal ? 'notes' and jsonb_typeof(meal->'notes') is distinct from 'string')
    or jsonb_typeof(meal->'occurred_at') is distinct from 'string'
    or meal->>'occurred_at' !~ '^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,6})?)?(Z|[+-]\d\d:\d\d)$'
    then raise exception 'Invalid meal'; end if;
  insert into public.agent_operations(owner_id,operation_id,payload_hash)
    values(person,op,fingerprint) on conflict do nothing returning meal_id into new_id;
  if found then
    insert into public.meals(id,owner_id,label,occurred_at,notes,items)
      values(new_id,person,meal->>'label',(meal->>'occurred_at')::timestamptz,
        coalesce(meal->>'notes',''),meal->'items');
  elsif not exists(select from public.agent_operations a
      where a.owner_id = person and a.operation_id = op and a.payload_hash = fingerprint)
    then raise exception 'Operation conflict';
  end if;
  return private.receipt(person,op);
end;
$$;

revoke all on function public.agent_request_access, public.agent_status, public.agent_history,
  public.agent_operation_status, public.agent_save, public.connection_request, public.revoke_access
  from public, anon, authenticated, service_role;
grant execute on function public.agent_request_access, public.agent_status, public.agent_history,
  public.agent_operation_status, public.agent_save to anon;
grant execute on function public.connection_request, public.revoke_access to authenticated;

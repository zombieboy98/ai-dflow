create schema if not exists private;

create table private.change_request_cooldowns (
  visitor text primary key check (visitor ~ '^[a-f0-9]{64}$'),
  next_at timestamptz not null
);

create index change_request_cooldowns_next_at_idx
  on private.change_request_cooldowns (next_at);

create table private.change_request_intake_slot (
  singleton boolean primary key check (singleton),
  lease_id uuid,
  expires_at timestamptz not null default '-infinity'
);

insert into private.change_request_intake_slot (singleton) values (true);

revoke all on private.change_request_cooldowns from public, anon, authenticated;
revoke all on private.change_request_intake_slot from public, anon, authenticated;
grant usage on schema private to service_role;
grant select, insert, update, delete on private.change_request_cooldowns to service_role;
grant select, update on private.change_request_intake_slot to service_role;

create function public.claim_change_request(visitor_key text, claim_id uuid)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  checked_at timestamptz;
  retry_at timestamptz;
  slot_expires_at timestamptz;
begin
  select expires_at into strict slot_expires_at
    from private.change_request_intake_slot
    where singleton
    for update;

  checked_at := clock_timestamp();
  if slot_expires_at > checked_at then
    return -1;
  end if;

  insert into private.change_request_cooldowns as cooldown (visitor, next_at)
  values (visitor_key, checked_at + interval '60 seconds')
  on conflict (visitor) do update set next_at = excluded.next_at
    where cooldown.next_at <= checked_at
  returning next_at into retry_at;

  if found then
    update private.change_request_intake_slot
      set lease_id = claim_id, expires_at = checked_at + interval '20 seconds'
      where singleton;
    delete from private.change_request_cooldowns
      where next_at < checked_at - interval '1 day';
    return 0;
  end if;

  select next_at into strict retry_at
    from private.change_request_cooldowns
    where visitor = visitor_key;

  return greatest(1, ceil(extract(epoch from (retry_at - clock_timestamp())))::integer);
end;
$$;

create function public.release_change_request(claim_id uuid)
returns void
language sql
security invoker
set search_path = ''
as $$
  update private.change_request_intake_slot
    set lease_id = null, expires_at = '-infinity'
    where singleton and lease_id = claim_id;
$$;

revoke execute on function public.claim_change_request(text, uuid) from public, anon, authenticated;
revoke execute on function public.release_change_request(uuid) from public, anon, authenticated;
grant execute on function public.claim_change_request(text, uuid) to service_role;
grant execute on function public.release_change_request(uuid) to service_role;

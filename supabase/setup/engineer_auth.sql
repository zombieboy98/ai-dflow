begin;

create function public.claim_engineer_sign_in(visitor_key text)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  with attempt as (
    insert into private.change_request_cooldowns as cooldown (visitor, next_at)
    values (visitor_key, statement_timestamp() + interval '15 seconds')
    on conflict (visitor) do update set next_at = excluded.next_at
      where cooldown.next_at <= statement_timestamp()
    returning visitor
  )
  select exists (select 1 from attempt);
$$;

revoke execute on function public.claim_engineer_sign_in(text) from public, anon, authenticated;
grant execute on function public.claim_engineer_sign_in(text) to service_role;

commit;

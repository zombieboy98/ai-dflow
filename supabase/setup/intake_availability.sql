begin;

create or replace function public.has_active_delivery_task()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from delivery.tasks where active_slot = 1);
$$;

create or replace function public.reactivate_blocked_delivery_task(p_task_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_intake_expires_at timestamptz;
begin
  select expires_at into strict v_intake_expires_at
    from private.change_request_intake_slot where singleton for update;

  if v_intake_expires_at > clock_timestamp()
    or exists (select 1 from delivery.tasks where active_slot = 1) then
    raise exception 'The delivery slot is occupied' using errcode = '55P03';
  end if;

  update delivery.tasks t
    set stage = case when r.readiness = 'ai-ready' then 'Todo' else 'Triage' end,
        active_slot = 1, finished_at = null, blocked_reason = null,
        head_sha = null, merge_sha = null, deployment_url = null,
        release_tag = null, build_number = null
    from delivery.change_requests r
    where t.id = p_task_id and t.stage = 'Blocked' and t.finished_at is not null
      and r.task_id = t.id and r.context is not null;
  if not found then return false; end if;

  insert into delivery.workflow_events (task_id, kind, actor, summary)
    values (p_task_id, 'task-reactivated', 'engineer', 'An engineer reactivated the blocked task.');
  return true;
end;
$$;

revoke execute on function public.has_active_delivery_task(),
  public.reactivate_blocked_delivery_task(uuid) from public, anon, authenticated;
grant execute on function public.has_active_delivery_task(),
  public.reactivate_blocked_delivery_task(uuid) to service_role;

commit;

begin;

create or replace function public.code_review_state(p_task uuid, p_head text)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'head', p_head,
    'status', case e.kind
      when 'code-review-approved' then 'approved'
      when 'code-review-changes-requested' then 'changes-requested'
      when 'code-review-started' then case when e.occurred_at > now() - interval '15 minutes' then 'running' else 'failed' end
      when 'code-review-queued' then case when e.occurred_at > now() - interval '60 seconds' then 'queued' else 'failed' end
      when 'code-review-failed' then 'failed'
      else 'waiting' end,
    'canRetry', coalesce(
      e.occurred_at <= now() - case when e.kind = 'code-review-started' then interval '15 minutes' else interval '60 seconds' end
      and e.kind not in ('code-review-approved', 'code-review-changes-requested'),
      t.created_at <= now() - interval '60 seconds'
    )
  )
  from delivery.tasks t
  left join lateral (
    select kind, occurred_at
      from delivery.workflow_events
      where task_id = p_task and head_sha = p_head
        and kind in ('draft-pr-opened', 'review-fixes-pushed', 'code-review-queued', 'code-review-started',
          'code-review-failed', 'code-review-approved', 'code-review-changes-requested')
      order by id desc limit 1
  ) e on true
  where t.id = p_task and t.active_slot = 1 and t.stage = 'Review'
    and t.github_pr_number is not null and t.head_sha = p_head;
$$;

create or replace function public.reserve_code_review_retry(p_task uuid, p_head text, p_repository text)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from delivery.tasks where id = p_task and github_repository = p_repository
    and active_slot = 1 and stage = 'Review' and head_sha = p_head for update;
  if not found or (public.code_review_state(p_task, p_head)->>'canRetry')::boolean is not true then
    return false;
  end if;

  insert into delivery.workflow_events (task_id, kind, actor, summary, head_sha)
    values (p_task, 'code-review-queued', 'workflow', 'Code review was queued from the delivery flow.', p_head);
  return true;
end;
$$;

create or replace function public.claim_code_review(p_task uuid, p_head text, p_pr integer, p_run text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  state text;
  repo text;
begin
  if p_run is null or p_run !~ '^[0-9]+[.][0-9]+$' then return false; end if;
  select github_repository into repo from delivery.tasks where id = p_task and active_slot = 1
    and stage = 'Review' and head_sha = p_head and github_pr_number = p_pr for update;
  if not found then return false; end if;

  state := public.code_review_state(p_task, p_head)->>'status';
  if state in ('running', 'approved', 'changes-requested') then return false; end if;

  insert into delivery.workflow_events (task_id, kind, actor, summary, head_sha, source_event_key, evidence_url)
    values (p_task, 'code-review-started', 'reviewer', 'The reviewer started reviewing the published commit.',
      p_head, 'code-review:' || p_run, 'https://github.com/' || repo || '/actions/runs/' || split_part(p_run, '.', 1))
    on conflict (task_id, source_event_key) do nothing;
  return found;
end;
$$;

create or replace function public.owns_code_review(p_task uuid, p_head text, p_pr integer, p_run text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select e.source_event_key = 'code-review:' || p_run and e.kind = 'code-review-started'
      and e.occurred_at > now() - interval '15 minutes'
    from delivery.tasks t
    join lateral (
      select kind, source_event_key, occurred_at from delivery.workflow_events
        where task_id = t.id and head_sha = p_head and kind like 'code-review-%'
        order by id desc limit 1
    ) e on true
    where t.id = p_task and t.active_slot = 1 and t.stage = 'Review'
      and t.head_sha = p_head and t.github_pr_number = p_pr
  ), false);
$$;

create or replace function public.finish_code_review(
  p_task uuid, p_head text, p_pr integer, p_run text, p_verdict text, p_review_id bigint
)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  repo text;
begin
  if p_verdict is null or p_verdict not in ('approve', 'request-changes', 'failed') or
     (p_verdict <> 'failed' and (p_review_id is null or p_review_id < 1)) then return false; end if;

  select github_repository into repo from delivery.tasks where id = p_task for update;
  if not found or not public.owns_code_review(p_task, p_head, p_pr, p_run) then return false; end if;

  insert into delivery.workflow_events (task_id, kind, actor, summary, head_sha, evidence_url)
    values (p_task,
      case p_verdict when 'approve' then 'code-review-approved'
        when 'request-changes' then 'code-review-changes-requested' else 'code-review-failed' end,
      'reviewer',
      case p_verdict when 'approve' then 'The reviewer found no blocking issues on the published commit.'
        when 'request-changes' then 'The reviewer requested changes on the published commit.'
        else 'The reviewer could not complete this attempt. Retry is available after the cooldown.' end,
      p_head, case when p_verdict = 'failed'
        then 'https://github.com/' || repo || '/actions/runs/' || split_part(p_run, '.', 1)
        else 'https://github.com/' || repo || '/pull/' || p_pr || '#pullrequestreview-' || p_review_id end);
  return true;
end;
$$;

revoke execute on function public.code_review_state(uuid,text), public.reserve_code_review_retry(uuid,text,text),
  public.claim_code_review(uuid,text,integer,text), public.owns_code_review(uuid,text,integer,text),
  public.finish_code_review(uuid,text,integer,text,text,bigint) from public, anon, authenticated;
grant execute on function public.code_review_state(uuid,text), public.reserve_code_review_retry(uuid,text,text),
  public.claim_code_review(uuid,text,integer,text), public.owns_code_review(uuid,text,integer,text),
  public.finish_code_review(uuid,text,integer,text,text,bigint) to service_role;

commit;

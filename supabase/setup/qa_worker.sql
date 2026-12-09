begin;

create or replace function public.claim_qa_smoke(
  p_task uuid, p_head text, p_repository text, p_run text
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  latest delivery.workflow_events%rowtype;
begin
  if p_run is null or p_run !~ '^[0-9]+[.][0-9]+$' then return false; end if;
  perform 1 from delivery.tasks where id = p_task and github_repository = p_repository
    and active_slot = 1 and stage in ('Review', 'Testing')
    and head_sha = p_head and github_pr_number is not null for update;
  if not found or (
    select kind from delivery.workflow_events where task_id = p_task and head_sha = p_head
      and kind like 'code-review-%' order by id desc limit 1
  ) is distinct from 'code-review-approved' then return false; end if;

  select * into latest from delivery.workflow_events where task_id = p_task and head_sha = p_head
    and kind in ('qa-smoke-started', 'qa-smoke-passed', 'qa-smoke-failed',
      'qa-acceptance-passed', 'qa-acceptance-failed')
    order by id desc limit 1;
  if latest.kind = 'qa-acceptance-passed' or (
    latest.kind = 'qa-smoke-started' and latest.occurred_at > clock_timestamp() - interval '20 minutes'
  ) then return false; end if;

  insert into delivery.workflow_events (task_id, kind, actor, summary, head_sha, evidence_url, source_event_key)
    values (p_task, 'qa-smoke-started', 'qa', 'Desktop and mobile browser checks started for the reviewed commit.',
      p_head, 'https://github.com/' || p_repository || '/actions/runs/' || split_part(p_run, '.', 1),
      'qa-smoke-start:' || p_run)
    on conflict (task_id, source_event_key) do nothing;
  if not found then return false; end if;
  update delivery.tasks set stage = 'Testing' where id = p_task;
  return true;
end;
$$;

create or replace function public.finish_qa_checks(
  p_task uuid, p_head text, p_repository text, p_run text, p_outcome text,
  p_artifact text, p_project text, p_reproduction text, p_actual text, p_acceptance text
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  latest delivery.workflow_events%rowtype;
  report text;
  outcome_kind text;
  outcome_summary text;
begin
  if p_run is null or p_run !~ '^[0-9]+[.][0-9]+$' or
    p_outcome is null or p_outcome not in ('passed', 'reproduced', 'infrastructure-error') or
    (p_acceptance is not null and p_acceptance not in ('passed', 'pending', 'failed')) or
    (p_acceptance in ('passed', 'pending') and p_outcome <> 'passed') or
    (p_acceptance = 'failed' and p_outcome = 'passed') or
    (p_artifact is not null and p_artifact !~ '^[0-9]+$') then return false; end if;

  perform 1 from delivery.tasks where id = p_task and github_repository = p_repository
    and active_slot = 1 and stage = 'Testing' and head_sha = p_head for update;
  if not found then return false; end if;
  select * into latest from delivery.workflow_events where task_id = p_task and head_sha = p_head
    and kind in ('qa-smoke-started', 'qa-smoke-passed', 'qa-smoke-failed',
      'qa-acceptance-passed', 'qa-acceptance-failed')
    order by id desc limit 1;
  if latest.source_event_key is distinct from 'qa-smoke-start:' || p_run then return false; end if;

  report := 'https://github.com/' || p_repository || '/actions/runs/' || split_part(p_run, '.', 1) ||
    coalesce('/artifacts/' || p_artifact, '');
  outcome_kind := case
    when p_acceptance = 'passed' then 'qa-acceptance-passed'
    when p_acceptance = 'failed' then 'qa-acceptance-failed'
    when p_outcome = 'passed' then 'qa-smoke-passed'
    else 'qa-smoke-failed'
  end;
  outcome_summary := case outcome_kind
    when 'qa-acceptance-passed' then 'All approved acceptance criteria passed on desktop and mobile.'
    when 'qa-acceptance-failed' then 'A required acceptance check could not pass. See the linked QA evidence.'
    when 'qa-smoke-passed' then 'Browser checks passed. Criteria without automated coverage still need acceptance testing.'
    else 'QA could not pass the smoke tests. See the linked workflow for details.'
  end;

  insert into delivery.qa_runs (
    task_id, head_sha, run_number, outcome, browser, viewport_width, viewport_height,
    reproduction, expected_result, actual_result, report_url
  )
  select p_task, p_head, coalesce(max(run_number), 0) + 1, p_outcome,
    case p_project when 'desktop' then 'Chromium desktop' when 'mobile' then 'Chromium mobile' end,
    case p_project when 'desktop' then 1280 when 'mobile' then 412 end,
    case p_project when 'desktop' then 720 when 'mobile' then 839 end,
    p_reproduction, case when p_acceptance is null then 'The smoke tests pass on desktop and mobile.'
      else 'The supported acceptance criteria pass on desktop and mobile.' end,
    p_actual, report from delivery.qa_runs where task_id = p_task;

  insert into delivery.workflow_events (task_id, kind, actor, summary, head_sha, evidence_url, source_event_key)
    values (p_task, outcome_kind, 'qa', outcome_summary, p_head, report, 'qa-smoke-finish:' || p_run);
  if p_outcome <> 'passed' then
    update delivery.tasks set stage = 'Review' where id = p_task;
  end if;
  return true;
end;
$$;

revoke all on function public.claim_qa_smoke(uuid,text,text,text),
  public.finish_qa_checks(uuid,text,text,text,text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.claim_qa_smoke(uuid,text,text,text),
  public.finish_qa_checks(uuid,text,text,text,text,text,text,text,text,text) to service_role;

commit;

begin;

create or replace function public.delivery_release_target(p_task uuid, p_head text, p_repo text)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('pr', t.github_pr_number, 'merge', t.merge_sha, 'stage', t.stage, 'build', t.build_number)
  from delivery.tasks t
  where t.id = p_task and t.head_sha = p_head and t.github_repository = p_repo
    and t.github_pr_number is not null
    and (t.stage = 'Released' or (t.active_slot = 1 and t.stage in ('Testing', 'Deploying')))
    and (
      select kind from delivery.workflow_events
      where task_id = t.id and head_sha = p_head and kind like 'code-review-%'
      order by id desc limit 1
    ) = 'code-review-approved'
    and (
      select kind from delivery.workflow_events
      where task_id = t.id and head_sha = p_head and (kind like 'qa-acceptance-%' or kind like 'qa-smoke-%')
      order by id desc limit 1
    ) = 'qa-acceptance-passed';
$$;

create or replace function public.record_delivery_release_step(
  p_task uuid, p_head text, p_repo text, p_step text, p_run text,
  p_merge text, p_site text
) returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  target delivery.tasks%rowtype;
  event_kind text;
  summary text;
  evidence text;
begin
  if p_run is null or p_run !~ '^[0-9]+[.][0-9]+$' then return false; end if;
  select * into target from delivery.tasks where id = p_task for update;
  if not found or public.delivery_release_target(p_task, p_head, p_repo) is null then return false; end if;
  evidence := 'https://github.com/' || p_repo || '/actions/runs/' || split_part(p_run, '.', 1);

  case p_step
    when 'merged' then
      if p_merge is null or p_merge !~ '^[a-f0-9]{40}$' then return false; end if;
      if target.merge_sha is not null then return target.merge_sha = p_merge; end if;
      if target.stage <> 'Testing' then return false; end if;
      update delivery.tasks set stage = 'Deploying', merge_sha = p_merge where id = p_task;
      event_kind := 'pr-merged';
      summary := 'GitHub merged the reviewed and tested commit.';
    when 'built' then
      if target.stage <> 'Deploying' or p_merge is null or target.merge_sha is distinct from p_merge then return false; end if;
      update delivery.tasks set build_number = coalesce(build_number, split_part(p_run, '.', 1)) where id = p_task;
      event_kind := 'build-passed';
      summary := 'The merged commit passed the production build and verification checks.';
    when 'released' then
      if target.stage = 'Released' then return target.merge_sha = p_merge; end if;
      if target.stage <> 'Deploying' or target.build_number is null or p_merge is null or target.merge_sha is distinct from p_merge or
        p_site is null or p_site !~ '^https://[A-Za-z0-9.-]+$' then return false; end if;
      update delivery.tasks set deployment_url = p_site, release_tag = 'game-' || p_merge where id = p_task;
      return public.finish_delivery_task(p_task, 'Released', 'The production game served the merged commit and passed its browser smoke test.', p_site);
    when 'merge-failed' then
      if target.stage <> 'Testing' then return false; end if;
      event_kind := p_step;
      summary := 'Merge could not proceed. See the workflow for the failed requirement.';
    when 'merge-waiting-approval' then
      if target.stage <> 'Testing' then return false; end if;
      event_kind := p_step;
      summary := 'Waiting for QA to submit a GitHub approval on the current commit.';
    when 'build-failed' then
      if target.stage <> 'Deploying' or target.merge_sha is distinct from p_merge then return false; end if;
      update delivery.tasks set build_number = null where id = p_task;
      event_kind := p_step;
      summary := 'The merged commit failed its build or verification checks.';
    when 'release-failed' then
      if target.stage <> 'Deploying' or target.merge_sha is distinct from p_merge then return false; end if;
      event_kind := p_step;
      summary := 'The production release could not be verified. See the linked run.';
    else return false;
  end case;

  insert into delivery.workflow_events (task_id, kind, actor, summary, head_sha, evidence_url, source_event_key)
    values (p_task, event_kind, 'workflow', summary, p_head, evidence, 'release:' || event_kind || ':' || p_run)
    on conflict (task_id, source_event_key) do nothing;
  return true;
end;
$$;

create or replace function public.queue_delivery_recovery(
  p_task uuid, p_head text, p_repo text, p_reason text, p_run text, p_diagnostic text
) returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  target delivery.tasks%rowtype;
  prior_repairs integer;
  summary text;
  evidence text;
begin
  if p_run is null or p_run !~ '^[0-9]+[.][0-9]+$' then return false; end if;
  select * into target from delivery.tasks where id = p_task for update;
  if not found or target.active_slot is distinct from 1 or
    public.delivery_release_target(p_task, p_head, p_repo) is null then return false; end if;
  summary := case
    when target.stage = 'Testing' and p_reason = 'merge-conflict' then
      'The pull request conflicts with main. Reapply the approved change to current main.'
    when target.stage = 'Deploying' and p_reason = 'build-failed' then
      'The merged commit failed verification. Diagnose the linked failure and repair it within the approved game files.'
    when target.stage = 'Deploying' and p_reason = 'release-smoke-failed' then
      'The production build served the expected commit but failed its browser smoke test. Repair it within the approved game files.'
    else null
  end;
  if summary is null then return false; end if;
  if nullif(btrim(p_diagnostic), '') is not null then
    summary := summary || E'\n' || left(p_diagnostic, 3000);
  end if;
  evidence := 'https://github.com/' || p_repo || '/actions/runs/' || split_part(p_run, '.', 1);

  select count(*) into prior_repairs from delivery.workflow_events
    where task_id = p_task and kind = 'delivery-recovery-queued';
  if prior_repairs >= 2 then
    perform public.finish_delivery_task(p_task, 'Blocked', 'Delivery repair limit reached. Engineer review required.', evidence);
    return false;
  end if;
  insert into delivery.workflow_events (task_id, kind, actor, summary, head_sha, evidence_url, source_event_key)
    values (p_task, 'delivery-recovery-queued', 'workflow', summary, p_head, evidence, 'delivery-recovery:' || p_run)
    on conflict (task_id, source_event_key) do nothing;
  if not found then return false; end if;
  update delivery.tasks set stage = 'Todo', github_pr_number = null, head_sha = null,
    merge_sha = null, build_number = null, deployment_url = null, release_tag = null where id = p_task;
  return true;
end;
$$;

create or replace function public.pending_delivery_recovery(p_task uuid, p_repo text)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('head', e.head_sha, 'summary', e.summary, 'evidence', e.evidence_url)
  from delivery.tasks t
  join lateral (
    select head_sha, summary, evidence_url from delivery.workflow_events
    where task_id = t.id and kind = 'delivery-recovery-queued'
    order by id desc limit 1
  ) e on true
  where t.id = p_task and t.github_repository = p_repo and t.active_slot = 1
    and t.stage in ('Todo', 'Doing') and t.github_pr_number is null and t.head_sha is null
    and not exists (
      select 1 from delivery.workflow_events
      where task_id = t.id and kind = 'task-reactivated' and occurred_at > (
        select max(occurred_at) from delivery.workflow_events where task_id = t.id and kind = 'delivery-recovery-queued'
      )
    );
$$;

revoke all on function public.delivery_release_target(uuid,text,text),
  public.record_delivery_release_step(uuid,text,text,text,text,text,text),
  public.queue_delivery_recovery(uuid,text,text,text,text,text),
  public.pending_delivery_recovery(uuid,text) from public, anon, authenticated;
grant execute on function public.delivery_release_target(uuid,text,text),
  public.record_delivery_release_step(uuid,text,text,text,text,text,text),
  public.queue_delivery_recovery(uuid,text,text,text,text,text),
  public.pending_delivery_recovery(uuid,text) to service_role;

commit;

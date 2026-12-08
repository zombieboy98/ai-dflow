begin;

alter table delivery.tasks
  add constraint tasks_github_reference_check check (
    github_repository ~ '^[a-z0-9_.-]+/[a-z0-9_.-]+$' and
    github_issue_number > 0 and (github_pr_number is null or github_pr_number > 0)
  ),
  add constraint tasks_commit_check check (
    (head_sha is null or head_sha ~ '^[a-f0-9]{40}$') and
    (merge_sha is null or merge_sha ~ '^[a-f0-9]{40}$')
  ),
  add constraint tasks_stage_check check (
    stage in ('Triage', 'Todo', 'Doing', 'Review', 'Testing', 'Deploying', 'Released', 'Blocked') and
    (finished_at is null or (finished_at >= created_at and stage in ('Blocked', 'Released'))) and
    (stage <> 'Blocked' or nullif(btrim(blocked_reason), '') is not null)
  ),
  add constraint tasks_active_slot_check check (
    (finished_at is null and active_slot is not distinct from 1) or
    (finished_at is not null and active_slot is null)
  ),
  add constraint tasks_release_check check (
    (deployment_url is null or deployment_url ~ '^https://[^[:space:]]+$') and
    (stage <> 'Released' or (
      finished_at is not null and merge_sha is not null and deployment_url is not null and
      nullif(btrim(release_tag), '') is not null and nullif(btrim(build_number), '') is not null
    ))
  );

alter table delivery.change_requests
  add constraint change_requests_content_check check (
    btrim(title) <> '' and btrim(proposal) <> '' and
    btrim(acceptance_criteria) <> '' and btrim(analysis_summary) <> ''
  ),
  add constraint change_requests_timing_check check (
    submitted_at <= analyzed_at and analyzed_at <= accepted_at
  ),
  add constraint change_requests_readiness_check check (
    readiness in ('needs-triage', 'needs-engineer-approval', 'needs-ai-ready', 'ai-ready') and
    (readiness = 'needs-triage' or context is not null) and
    ((readiness = 'ai-ready') = (agent_scope is not null)) and
    (readiness not in ('needs-ai-ready', 'ai-ready') or
      context->>'kind' = 'scoped-game-change' or engineer_approved_at is not null)
  );

alter table delivery.qa_runs
  add constraint qa_runs_identity_check check (
    run_number > 0 and head_sha ~ '^[a-f0-9]{40}$' and
    outcome in ('passed', 'reproduced', 'infrastructure-error')
  ),
  add constraint qa_runs_viewport_check check (
    (viewport_width is null and viewport_height is null) or
    (viewport_width is not null and viewport_height is not null and
      viewport_width > 0 and viewport_height > 0)
  ),
  add constraint qa_runs_evidence_check check (
    report_url ~ '^https://[^[:space:]]+$' and
    (screenshot_url is null or screenshot_url ~ '^https://[^[:space:]]+$') and
    (trace_url is null or trace_url ~ '^https://[^[:space:]]+$') and
    (outcome <> 'reproduced' or (
      nullif(btrim(reproduction), '') is not null and
      nullif(btrim(expected_result), '') is not null and
      nullif(btrim(actual_result), '') is not null and
      nullif(btrim(browser), '') is not null and viewport_width is not null
    ))
  );

alter table delivery.workflow_events
  add constraint workflow_events_content_check check (
    btrim(kind) <> '' and btrim(summary) <> '' and
    actor in ('visitor', 'intake', 'maintainer', 'engineer', 'developer', 'reviewer', 'qa', 'workflow', 'github', 'vercel') and
    (head_sha is null or head_sha ~ '^[a-f0-9]{40}$') and
    (evidence_url is null or evidence_url ~ '^https://[^[:space:]]+$')
  );

alter table delivery.tasks enable row level security;
alter table delivery.change_requests enable row level security;
alter table delivery.qa_runs enable row level security;
alter table delivery.workflow_events enable row level security;

create policy "Read tasks" on delivery.tasks for select to anon, authenticated using (true);
create policy "Read accepted requests" on delivery.change_requests for select to anon, authenticated using (true);
create policy "Read QA history" on delivery.qa_runs for select to anon, authenticated using (true);
create policy "Read workflow history" on delivery.workflow_events for select to anon, authenticated using (true);

revoke all on schema delivery from public, anon, authenticated, service_role;
grant usage on schema delivery to anon, authenticated, service_role;

revoke all on delivery.tasks, delivery.change_requests, delivery.qa_runs, delivery.workflow_events
  from public, anon, authenticated, service_role;
grant select on delivery.tasks, delivery.change_requests, delivery.qa_runs, delivery.workflow_events
  to anon, authenticated, service_role;
grant update (github_pr_number, stage, head_sha, merge_sha, deployment_url, release_tag, build_number, blocked_reason)
  on delivery.tasks to service_role;
grant insert on delivery.qa_runs, delivery.workflow_events to service_role;
grant usage on sequence delivery.workflow_events_id_seq to service_role;

create view public.change_request_history with (security_invoker = true) as
  select r.task_id, r.title, r.proposal, r.acceptance_criteria, r.analysis_summary,
    r.submitted_at, r.analyzed_at, r.accepted_at, r.readiness,
    t.github_repository, t.github_issue_number, t.github_pr_number, t.stage,
    t.head_sha, t.merge_sha, t.deployment_url, t.release_tag, t.build_number, t.blocked_reason, t.finished_at
  from delivery.change_requests r join delivery.tasks t on t.id = r.task_id;

create view public.change_request_history_qa with (security_invoker = true) as
  select id, task_id, head_sha, run_number, outcome, browser, viewport_width, viewport_height,
    reproduction, expected_result, actual_result, report_url, screenshot_url, trace_url, recorded_at
  from delivery.qa_runs;

create view public.change_request_history_events with (security_invoker = true) as
  select id, task_id, kind, actor, summary, head_sha, evidence_url, occurred_at
  from delivery.workflow_events;

revoke all on public.change_request_history, public.change_request_history_qa, public.change_request_history_events
  from public, anon, authenticated, service_role;
grant select on public.change_request_history, public.change_request_history_qa, public.change_request_history_events
  to anon, authenticated, service_role;

create function public.create_delivery_task(
  p_context jsonb,
  p_analysis_summary text,
  p_submitted_at timestamptz,
  p_analyzed_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task_id uuid;
  v_created_at timestamptz;
  v_repository text := lower(p_context->>'repository');
  v_issue integer := (p_context->>'issue')::integer;
  v_kind text := p_context->>'kind';
  v_criteria text;
  v_readiness text;
begin
  if p_context->'version' is distinct from '1'::jsonb or
    v_kind is null or v_kind not in (
      'scoped-game-change', 'new-dependency', 'major-refactor', 'architecture-change', 'save-format-change'
    ) or jsonb_typeof(p_context->'criteria') is distinct from 'array' then
    raise exception 'Invalid change request context' using errcode = '22023';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_context->'criteria') as items(criterion)
    where jsonb_typeof(criterion) <> 'string' or btrim(criterion #>> '{}') = ''
  ) then
    raise exception 'Invalid change request criteria' using errcode = '22023';
  end if;

  select string_agg(criterion, chr(10)) into v_criteria
    from jsonb_array_elements_text(p_context->'criteria') as items(criterion);

  select id into v_task_id
    from delivery.tasks
    where github_repository = v_repository and github_issue_number = v_issue;

  if found then
    update delivery.change_requests
      set context = p_context,
          readiness = case when v_kind = 'scoped-game-change' then 'needs-ai-ready' else 'needs-engineer-approval' end
      where task_id = v_task_id and context is null and readiness = 'needs-triage'
        and exists (select 1 from delivery.tasks where id = v_task_id and active_slot = 1)
      returning readiness into v_readiness;
    if found then
      insert into delivery.workflow_events (task_id, kind, actor, summary)
        values (v_task_id, 'context-captured', 'workflow', 'The versioned issue context was added to the task.');
    end if;
    return v_task_id;
  end if;

  insert into delivery.tasks (github_repository, github_issue_number)
    values (v_repository, v_issue)
    on conflict (github_repository, github_issue_number) do nothing
    returning id, created_at into v_task_id, v_created_at;

  if not found then
    select id into strict v_task_id
      from delivery.tasks
      where github_repository = v_repository and github_issue_number = v_issue;
    return v_task_id;
  end if;

  insert into delivery.change_requests (
    task_id, title, proposal, acceptance_criteria, analysis_summary, submitted_at, analyzed_at, accepted_at, context, readiness
  ) values (
    v_task_id, p_context->>'title', p_context->>'proposal', v_criteria, p_analysis_summary,
    p_submitted_at, p_analyzed_at, v_created_at, p_context,
    case when v_kind = 'scoped-game-change' then 'needs-ai-ready' else 'needs-engineer-approval' end
  );

  insert into delivery.workflow_events (task_id, kind, actor, summary, occurred_at)
    values
      (v_task_id, 'request-submitted', 'visitor', 'A Pocket Courier change was requested.', p_submitted_at),
      (v_task_id, 'analysis-passed', 'intake', p_analysis_summary, p_analyzed_at),
      (v_task_id, 'task-created', 'workflow', 'The GitHub issue was linked and the task was created.', v_created_at);

  return v_task_id;
end;
$$;

create function public.get_active_change_request()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'taskId', r.task_id,
    'status', r.readiness,
    'request', r.context,
    'scope', r.agent_scope,
    'engineerApproved', r.engineer_approved_at is not null
  )
  from delivery.change_requests r
  join delivery.tasks t on t.id = r.task_id
  where t.active_slot = 1 and r.context is not null;
$$;

create function public.approve_engineer_change(p_task_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from delivery.tasks where id = p_task_id and active_slot = 1 for update;
  if not found then return false; end if;

  update delivery.change_requests
    set engineer_approved_at = clock_timestamp(), readiness = 'needs-ai-ready'
    where task_id = p_task_id and readiness = 'needs-engineer-approval';
  if not found then return false; end if;

  insert into delivery.workflow_events (task_id, kind, actor, summary)
    values (p_task_id, 'engineering-approved', 'engineer', 'An engineer approved the request.');
  return true;
end;
$$;

create function public.mark_change_ai_ready(p_task_id uuid, p_scope jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if nullif(btrim(p_scope->>'summary'), '') is null or
    jsonb_typeof(p_scope->'criteria') is distinct from 'array' or
    jsonb_typeof(p_scope->'writableFiles') is distinct from 'array' then
    raise exception 'Invalid agent scope' using errcode = '22023';
  end if;

  if jsonb_array_length(p_scope->'criteria') = 0 or
    jsonb_array_length(p_scope->'writableFiles') = 0 or
    exists (
      select 1 from jsonb_array_elements(p_scope->'criteria') as items(criterion)
      where jsonb_typeof(criterion) <> 'string' or btrim(criterion #>> '{}') = ''
    ) or
    exists (
      select 1 from jsonb_array_elements_text(p_scope->'writableFiles') as items(path)
      where path is null or path !~ '^game/(src|assets)/[^/]+(/[^/]+)*$' or position(chr(92) in path) > 0 or
        path ~* '(^|/)([.][^/]*|node_modules|package[.]json|[^/]*lock[.](json|yaml|yml)|(pnpm-workspace|tsconfig([.][^/]+)?|(vite|eslint|vercel)[.]config)[.][^/]+)(/|$)'
    ) then
    raise exception 'Invalid agent criteria or writable files' using errcode = '22023';
  end if;

  perform 1 from delivery.tasks where id = p_task_id and active_slot = 1 and stage = 'Triage' for update;
  if not found then return false; end if;

  update delivery.change_requests
    set agent_scope = p_scope, readiness = 'ai-ready'
    where task_id = p_task_id and readiness = 'needs-ai-ready';
  if not found then return false; end if;

  update delivery.tasks set stage = 'Todo' where id = p_task_id;
  insert into delivery.workflow_events (task_id, kind, actor, summary)
    values (p_task_id, 'ai-ready', 'engineer', 'An engineer approved the implementation scope for the Dev Agent.');
  return true;
end;
$$;

revoke execute on function public.create_delivery_task(jsonb, text, timestamptz, timestamptz),
  public.get_active_change_request(), public.approve_engineer_change(uuid), public.mark_change_ai_ready(uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.create_delivery_task(jsonb, text, timestamptz, timestamptz),
  public.get_active_change_request(), public.approve_engineer_change(uuid), public.mark_change_ai_ready(uuid, jsonb)
  to service_role;

create function public.finish_delivery_task(
  p_task_id uuid,
  p_stage text,
  p_summary text,
  p_evidence_url text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_finished_at timestamptz;
begin
  if p_stage is null or p_stage not in ('Released', 'Blocked') then
    raise exception 'Expected a terminal task stage' using errcode = '22023';
  end if;

  update delivery.tasks
    set stage = p_stage,
        blocked_reason = case when p_stage = 'Blocked' then p_summary end,
        active_slot = null,
        finished_at = clock_timestamp()
    where id = p_task_id and finished_at is null
    returning finished_at into v_finished_at;

  if not found then
    return false;
  end if;

  insert into delivery.workflow_events (task_id, kind, actor, summary, evidence_url, occurred_at)
    values (
      p_task_id, case when p_stage = 'Released' then 'task-released' else 'task-blocked' end,
      'workflow', p_summary, p_evidence_url, v_finished_at
    );

  return true;
end;
$$;

revoke execute on function public.finish_delivery_task(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.finish_delivery_task(uuid, text, text, text) to service_role;

commit;

begin;

create table if not exists private.developer_runs (
  task_id uuid primary key references delivery.tasks(id),
  run_id text not null check (run_id ~ '^[0-9]+$'),
  review_id text check (review_id ~ '^[0-9]+$'),
  previous_stage text not null check (previous_stage in ('Todo', 'Review')),
  expected_head text,
  candidate_head text,
  expires_at timestamptz not null
);

revoke all on private.developer_runs from public, anon, authenticated, service_role;

create or replace function public.claim_developer_run(
  p_task uuid, p_run text, p_review text, p_head text
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  task delivery.tasks%rowtype;
  saved private.developer_runs%rowtype;
begin
  if p_run is null or p_run !~ '^[0-9]+$' then return false; end if;
  select * into task from delivery.tasks where id = p_task and active_slot = 1 for update;
  if not found or not exists (
    select 1 from delivery.change_requests where task_id = p_task and readiness = 'ai-ready'
  ) then return false; end if;

  select * into saved from private.developer_runs where task_id = p_task;
  if found then
    if saved.candidate_head is not null or
      (saved.run_id <> p_run and saved.expires_at > clock_timestamp()) then
      return false;
    end if;
    if task.stage <> 'Doing' then return false; end if;
    task.stage := saved.previous_stage;
  end if;

  if p_review is null then
    if task.stage <> 'Todo' or task.github_pr_number is not null or task.head_sha is not null or p_head is not null then
      return false;
    end if;
  elsif task.stage <> 'Review' or task.github_pr_number is null or p_head is null or
    task.head_sha is distinct from p_head or exists (
      select 1 from delivery.workflow_events
        where task_id = p_task and source_event_key = 'developer-review:' || p_review
    ) then return false;
  end if;

  insert into private.developer_runs (task_id, run_id, review_id, previous_stage, expected_head, expires_at)
    values (p_task, p_run, p_review, task.stage, p_head, clock_timestamp() + interval '40 minutes')
    on conflict (task_id) do update set run_id = excluded.run_id, review_id = excluded.review_id,
      previous_stage = excluded.previous_stage, expected_head = excluded.expected_head,
      expires_at = excluded.expires_at;
  update delivery.tasks set stage = 'Doing', blocked_reason = null where id = p_task;
  insert into delivery.workflow_events (task_id, kind, actor, summary, evidence_url, occurred_at)
    values (p_task, 'development-started', 'workflow', case when p_review is null
      then 'The worker claimed the approved task.'
      else 'The worker claimed an engineer review on the current commit.' end,
      'https://github.com/' || task.github_repository || '/actions/runs/' || p_run, clock_timestamp());
  return true;
end;
$$;

create or replace function public.pin_developer_candidate(p_task uuid, p_run text, p_head text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  task delivery.tasks%rowtype;
begin
  if p_head is null or p_head !~ '^[a-f0-9]{40}$' then return false; end if;
  select * into task from delivery.tasks where id = p_task and active_slot = 1 and stage = 'Doing' for update;
  if not found or not exists (
    select 1 from delivery.change_requests where task_id = p_task and readiness = 'ai-ready'
  ) then return false; end if;

  update private.developer_runs set candidate_head = p_head
    where task_id = p_task and run_id = p_run and expected_head is not distinct from task.head_sha and
      ((candidate_head is null and expires_at > clock_timestamp()) or candidate_head = p_head);
  return found;
end;
$$;

create or replace function public.finish_developer_run(p_task uuid, p_run text, p_head text, p_pr integer)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  task delivery.tasks%rowtype;
  saved private.developer_runs%rowtype;
begin
  select * into task from delivery.tasks where id = p_task and active_slot = 1 for update;
  if not found then return false; end if;
  if task.stage = 'Review' and task.head_sha = p_head and task.github_pr_number = p_pr then return true; end if;
  if task.stage <> 'Doing' or p_pr is null or p_pr < 1 or
      (task.github_pr_number is not null and task.github_pr_number <> p_pr) then return false; end if;

  delete from private.developer_runs where task_id = p_task and run_id = p_run and candidate_head = p_head
    and expected_head is not distinct from task.head_sha returning * into saved;
  if not found then return false; end if;
  update delivery.tasks set stage = 'Review', head_sha = p_head, github_pr_number = p_pr where id = p_task;
  insert into delivery.workflow_events (task_id, kind, actor, summary, head_sha, evidence_url, source_event_key)
    values (p_task, case when saved.review_id is null then 'draft-pr-opened' else 'review-fixes-pushed' end,
      'workflow', case when saved.review_id is null then 'A validated candidate was published as a draft pull request.'
       else 'Validated review fixes were pushed to the existing pull request.' end,
      p_head, 'https://github.com/' || task.github_repository || '/pull/' || p_pr,
      case when saved.review_id is not null then 'developer-review:' || saved.review_id end);
  return true;
end;
$$;

create or replace function public.release_developer_run(p_task uuid, p_run text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  saved private.developer_runs%rowtype;
begin
  perform 1 from delivery.tasks where id = p_task and active_slot = 1 and stage = 'Doing' for update;
  if not found then return false; end if;

  delete from private.developer_runs where task_id = p_task and run_id = p_run and candidate_head is null
    returning * into saved;
  if not found then return false; end if;

  update delivery.tasks set stage = saved.previous_stage where id = p_task;
  insert into delivery.workflow_events (task_id, kind, actor, summary)
    values (p_task, 'development-failed', 'workflow', 'The candidate was not published. See the GitHub Actions run for details.');
  return true;
end;
$$;

revoke execute on function public.claim_developer_run(uuid,text,text,text),
  public.pin_developer_candidate(uuid,text,text), public.finish_developer_run(uuid,text,text,integer),
  public.release_developer_run(uuid,text) from public, anon, authenticated;
grant execute on function public.claim_developer_run(uuid,text,text,text),
  public.pin_developer_candidate(uuid,text,text), public.finish_developer_run(uuid,text,text,integer),
  public.release_developer_run(uuid,text) to service_role;

commit;

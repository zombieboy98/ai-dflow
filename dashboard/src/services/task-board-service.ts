import {
  readinessLabels,
  type RequestReadiness,
} from "@ai-dflow/contracts/change-request";
import type { Stage } from "@ai-dflow/workflow/policy";
import {
  taskHistory,
  type RecordedTaskEvent,
  type TaskHistoryEvent,
} from "../lib/task-history.ts";
import { queryTaskBoardValue, queryValue } from "./postgres.ts";

export type TaskBoardEntry = Readonly<{
  id: string | number;
  title: string;
  stage: Stage;
  readiness: string;
}>;

export type TaskDetails = TaskBoardEntry &
  Readonly<{
    criteria: readonly string[];
    history: readonly TaskHistoryEvent[];
    issueUrl?: string;
    pullRequestUrl?: string;
  }>;

type BoardRow = Readonly<{
  task_id: string;
  title: string;
  stage: Stage;
  readiness: RequestReadiness;
}>;

type DetailsRow = BoardRow &
  Readonly<{
    acceptance_criteria: string;
    github_repository: string;
    github_issue_number: number | null;
    github_pr_number: number | null;
    submitted_at: string;
    events: readonly RecordedTaskEvent[];
  }>;

function boardEntry(row: BoardRow): TaskBoardEntry {
  return {
    id: row.task_id,
    title: row.title,
    stage: row.stage,
    readiness: readinessLabels[row.readiness],
  };
}

export async function listTaskBoardEntries(): Promise<TaskBoardEntry[]> {
  const rows = await queryTaskBoardValue(
    (sql) => sql<{ value: BoardRow[] }[]>`
    select coalesce(jsonb_agg(board order by board.finished_at nulls first, board.accepted_at desc), '[]'::jsonb) as value
    from (
      select task_id, title, stage, readiness, finished_at, accepted_at
      from public.change_request_history
      order by finished_at nulls first, accepted_at desc
      limit 50
    ) board`,
  );
  return rows.map(boardEntry);
}

export async function readTaskDetails(id: string): Promise<TaskDetails | null> {
  const row = await queryValue(
    (sql) => sql<{ value: DetailsRow | null }[]>`
    select (
      select to_jsonb(request) || jsonb_build_object('events', coalesce(history.events, '[]'::jsonb))
      from public.change_request_history request
      cross join lateral (
        select jsonb_agg(jsonb_build_object(
          'id', event.id::text, 'kind', event.kind, 'actor', event.actor,
          'detail', event.summary, 'at', event.occurred_at, 'evidenceUrl', event.evidence_url
        ) order by event.occurred_at desc, event.id desc) as events
        from public.change_request_history_events event
        where event.task_id = request.task_id
      ) history
      where request.task_id = ${id}::uuid
    ) as value`,
  );
  if (!row) return null;
  const repository = "https://github.com/" + row.github_repository;
  return {
    ...boardEntry(row),
    criteria: row.acceptance_criteria
      .split(/\r?\n/)
      .map((item) => item.trim())
      .filter(Boolean),
    history: taskHistory(row.events, row.submitted_at, row.stage),
    ...(row.github_issue_number
      ? { issueUrl: `${repository}/issues/${row.github_issue_number}` }
      : {}),
    ...(row.github_pr_number
      ? { pullRequestUrl: `${repository}/pull/${row.github_pr_number}` }
      : {}),
  };
}

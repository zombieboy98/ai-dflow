import {
  readinessLabels,
  type RequestReadiness,
} from "@ai-dflow/contracts/change-request";
import type { Stage } from "@ai-dflow/workflow/policy";
import { queryValue } from "./postgres.ts";

export type TaskBoardEntry = Readonly<{
  id: string | number;
  title: string;
  stage: Stage;
  readiness: string;
  criteria: readonly string[];
  history: readonly { title: string; detail: string }[];
  issueUrl?: string;
  pullRequestUrl?: string;
}>;

type HistoryRow = Readonly<{
  task_id: string;
  title: string;
  stage: Stage;
  readiness: RequestReadiness;
  acceptance_criteria: string;
  github_repository: string;
  github_issue_number: number | null;
  github_pr_number: number | null;
  events: TaskBoardEntry["history"];
}>;

export async function listTaskBoardEntries(): Promise<TaskBoardEntry[]> {
  const rows = await queryValue(
    (sql) => sql<{ value: HistoryRow[] }[]>`
    select coalesce(jsonb_agg(board order by board.finished_at nulls first, board.accepted_at desc), '[]'::jsonb) as value
    from (
      select recent.*, coalesce(history.events, '[]'::jsonb) as events
      from (
        select task_id, title, stage, readiness, acceptance_criteria, github_repository,
               github_issue_number, github_pr_number, finished_at, accepted_at
        from public.change_request_history
        order by finished_at nulls first, accepted_at desc
        limit 50
      ) recent
      cross join lateral (
        select jsonb_agg(jsonb_build_object(
          'title', initcap(replace(event.kind, '-', ' ')),
          'detail', event.summary
        ) order by event.occurred_at, event.id) as events
        from (
          select kind, summary, occurred_at, id
          from public.change_request_history_events
          where task_id = recent.task_id
          order by occurred_at desc, id desc
          limit 20
        ) event
      ) history
    ) board`,
  );

  return rows.map((row) => {
    const repository = "https://github.com/" + row.github_repository;
    return {
      id: row.task_id,
      title: row.title,
      stage: row.stage,
      readiness: readinessLabels[row.readiness],
      criteria: row.acceptance_criteria
        .split(/\r?\n/)
        .map((item) => item.trim())
        .filter(Boolean),
      history: row.events,
      ...(row.github_issue_number
        ? { issueUrl: `${repository}/issues/${row.github_issue_number}` }
        : {}),
      ...(row.github_pr_number
        ? { pullRequestUrl: `${repository}/pull/${row.github_pr_number}` }
        : {}),
    };
  });
}

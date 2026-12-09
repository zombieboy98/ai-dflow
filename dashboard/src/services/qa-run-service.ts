import type postgres from "postgres";
import { queryValue } from "./postgres.ts";

type QaTarget = Readonly<{
  taskId: string;
  head: string;
  repository: string;
  run: string;
}>;

export type SmokeResult =
  | Readonly<{ outcome: "passed" | "infrastructure-error" }>
  | Readonly<{
      outcome: "reproduced";
      project: "desktop" | "mobile";
      reproduction: string;
      actual: string;
    }>;

export function claimQaSmoke({ taskId, head, repository, run }: QaTarget) {
  return queryValue(
    (sql) => sql<{ value: boolean }[]>`
      select public.claim_qa_smoke(${taskId}::uuid, ${head}, ${repository}, ${run}) as value`,
  );
}

export function finishQaSmoke(
  { taskId, head, repository, run }: QaTarget,
  result: SmokeResult,
  artifact: string | null,
  acceptance: "passed" | "pending" | "failed" | null,
) {
  const failure = result.outcome === "reproduced" ? result : null;
  return queryValue(
    (sql) => sql<{ value: boolean }[]>`
      select public.finish_qa_checks(
        ${taskId}::uuid, ${head}, ${repository}, ${run}, ${result.outcome}, ${artifact},
        ${failure?.project ?? null}, ${failure?.reproduction ?? null}, ${failure?.actual ?? null}, ${acceptance}
      ) as value`,
  );
}

type QaResumeStatus = "ready" | "queued" | null;

function qaResumeStatus(
  sql: postgres.Sql | postgres.TransactionSql,
  taskId: string,
  head: string,
) {
  return sql<{ value: QaResumeStatus }[]>`
    select (
      select case
        when e.kind = 'qa-smoke-started'
             and e.occurred_at > now() - interval '20 minutes' then null
        when e.kind in ('qa-acceptance-passed', 'code-review-approved')
             and e.occurred_at > now() - interval '60 seconds' then null
        when exists (
          select 1 from delivery.workflow_events retry
          where retry.task_id = e.task_id and retry.head_sha = e.head_sha
            and retry.kind = 'qa-resume-queued' and retry.id > e.id
            and retry.occurred_at > now() - interval '90 seconds'
        ) then 'queued'
        else 'ready'
      end
      from delivery.workflow_events e
      where e.task_id = ${taskId}::uuid and e.head_sha = ${head}
        and e.kind in ('qa-smoke-started', 'qa-smoke-passed', 'qa-smoke-failed',
          'qa-acceptance-passed', 'qa-acceptance-failed', 'code-review-approved')
      order by e.id desc limit 1
    ) as value
  `;
}

export function readQaResumeStatus(taskId: string, head: string) {
  return queryValue((sql) => qaResumeStatus(sql, taskId, head));
}

export function reserveQaResume(
  taskId: string,
  head: string,
  repository: string,
) {
  return queryValue((sql) =>
    sql.begin(async (transaction) => {
      const [task] = await transaction`
        select id from delivery.tasks t where t.id = ${taskId}::uuid
          and t.active_slot = 1 and t.stage in ('Review', 'Testing')
          and t.github_repository = ${repository} and t.head_sha = ${head}
          and t.github_pr_number is not null
          and (
            select kind from delivery.workflow_events
            where task_id = t.id and head_sha = t.head_sha and kind like 'code-review-%'
            order by id desc limit 1
          ) = 'code-review-approved'
        for update
      `;
      if (
        !task ||
        (await qaResumeStatus(transaction, taskId, head))[0]?.value !== "ready"
      )
        return [{ value: null }];
      return await transaction<{ value: string }[]>`
        insert into delivery.workflow_events (task_id, kind, actor, summary, head_sha)
        values (${taskId}::uuid, 'qa-resume-queued', 'workflow', 'QA resume requested for the reviewed commit.', ${head})
        returning id::text as value
      `;
    }),
  );
}

export async function releaseQaResume(
  taskId: string,
  reservation: string,
): Promise<void> {
  await queryValue(
    (sql) => sql<{ value: boolean }[]>`
    with removed as (
      delete from delivery.workflow_events
      where id = ${reservation}::bigint and task_id = ${taskId}::uuid and kind = 'qa-resume-queued'
      returning id
    )
    select exists(select 1 from removed) as value
  `,
  );
}

export async function linkQaResumeRun(
  taskId: string,
  reservation: string,
  runUrl: string,
): Promise<void> {
  await queryValue(
    (sql) => sql<{ value: boolean }[]>`
    with linked as (
      update delivery.workflow_events
      set evidence_url = ${runUrl}
      where id = ${reservation}::bigint and task_id = ${taskId}::uuid and kind = 'qa-resume-queued'
      returning id
    )
    select exists(select 1 from linked) as value
  `,
  );
}

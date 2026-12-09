import {
  canResumeDeveloper,
  developerDispatchEvents,
  type DeveloperDispatchEvent,
} from "../lib/developer-dispatch-state.ts";
import { queryValue } from "./postgres.ts";

type DispatchMode = "initial" | "resume";

export function reserveDeveloperDispatch(
  taskId: string,
  repository: string,
  mode: DispatchMode,
) {
  return queryValue<string | null>((sql) =>
    sql.begin(async (transaction) => {
      const [task] = await transaction<{ elapsed_seconds: number }[]>`SELECT
        extract(epoch FROM clock_timestamp() - t.created_at)::float8 AS elapsed_seconds
      FROM delivery.tasks t JOIN delivery.change_requests r ON r.task_id = t.id
      WHERE t.id = ${taskId}::uuid AND t.github_repository = ${repository} AND t.active_slot = 1
        AND t.stage = 'Todo' AND t.github_pr_number IS NULL AND t.head_sha IS NULL AND r.readiness = 'ai-ready'
      FOR UPDATE OF t`;
      if (!task) return [{ value: null }];

      const [last] = await transaction<
        { kind: DeveloperDispatchEvent; elapsed_seconds: number }[]
      >`SELECT e.kind,
        extract(epoch FROM clock_timestamp() - e.occurred_at)::float8 AS elapsed_seconds
      FROM delivery.workflow_events e WHERE e.task_id = ${taskId}::uuid
        AND e.kind IN ${transaction([...developerDispatchEvents])}
      ORDER BY e.id DESC LIMIT 1`;
      const eligible =
        mode === "initial"
          ? !last
          : canResumeDeveloper(
              last?.kind ?? null,
              last?.elapsed_seconds ?? task.elapsed_seconds,
            );
      if (!eligible) return [{ value: null }];

      return transaction<
        { value: string }[]
      >`INSERT INTO delivery.workflow_events (task_id, kind, actor, summary)
      VALUES (${taskId}::uuid, 'developer-dispatch-queued', 'workflow', 'The Developer workflow dispatch was requested.')
      RETURNING id::text AS value`;
    }),
  );
}

export function recordDeveloperDispatch(
  taskId: string,
  reservation: string,
  sent: boolean,
) {
  const kind = sent ? "developer-dispatched" : "developer-dispatch-failed";
  const summary = sent
    ? "GitHub Actions accepted the Developer workflow dispatch."
    : "GitHub Actions could not start the Developer workflow. Resume it from the delivery flow after the cooldown.";
  return queryValue((sql) =>
    sql.begin(async (transaction) => {
      const [task] = await transaction<{ id: string }[]>`SELECT id
        FROM delivery.tasks WHERE id = ${taskId}::uuid AND active_slot = 1 AND stage = 'Todo'
        FOR UPDATE`;
      if (!task) return [{ value: false }];

      return transaction<{ value: boolean }[]>`
        WITH event AS (
          INSERT INTO delivery.workflow_events (task_id, kind, actor, summary, source_event_key)
          SELECT ${task.id}::uuid, ${kind}, 'workflow', ${summary}, 'developer-dispatch:' || ${reservation}::text
          WHERE ${reservation}::bigint = (
            SELECT e.id FROM delivery.workflow_events e WHERE e.task_id = ${task.id}::uuid
              AND e.kind IN ${transaction([...developerDispatchEvents])}
            ORDER BY e.id DESC LIMIT 1
          )
          ON CONFLICT (task_id, source_event_key) DO NOTHING
          RETURNING id
        )
        SELECT EXISTS (SELECT 1 FROM event) AS value`;
    }),
  );
}

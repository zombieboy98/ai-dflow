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

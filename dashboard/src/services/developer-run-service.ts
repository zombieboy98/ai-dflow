import { queryValue } from "./postgres.ts";

export function readDeveloperTask(repository: string) {
  return queryValue(
    (sql) => sql<
      {
        value: {
          approval: unknown;
          stage: string;
          pr: number | null;
          head: string | null;
        } | null;
      }[]
    >`
    select (
      select jsonb_build_object('approval', public.get_active_change_request(),
        'stage', stage, 'pr', github_pr_number, 'head', head_sha)
      from delivery.tasks where active_slot = 1 and github_repository = ${repository}
    ) as value`,
  );
}

export function claimDeveloperRun(
  task: string,
  run: string,
  review: string | null,
  head: string | null,
) {
  return queryValue(
    (sql) => sql<{ value: boolean }[]>`
    select public.claim_developer_run(${task}::uuid, ${run}, ${review}, ${head}) as value`,
  );
}

export function pinDeveloperCandidate(task: string, run: string, head: string) {
  return queryValue(
    (sql) => sql<{ value: boolean }[]>`
    select public.pin_developer_candidate(${task}::uuid, ${run}, ${head}) as value`,
  );
}

export function finishDeveloperRun(
  task: string,
  run: string,
  head: string,
  pr: number,
) {
  return queryValue(
    (sql) => sql<{ value: boolean }[]>`
    select public.finish_developer_run(${task}::uuid, ${run}, ${head}, ${pr}::integer) as value`,
  );
}

export function releaseDeveloperRun(task: string, run: string) {
  return queryValue(
    (sql) => sql<{ value: boolean }[]>`
    select public.release_developer_run(${task}::uuid, ${run}) as value`,
  );
}

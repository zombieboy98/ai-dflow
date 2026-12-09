import { DeliveryDatabaseError, queryValue } from "./postgres.ts";

type Target = Readonly<{ taskId: string; head: string; repository: string }>;

type ReleaseTarget = Readonly<{
  pr: number;
  stage: "Testing" | "Deploying" | "Released";
  merge: string | null;
  build: string | null;
}>;

type Step =
  | "merged"
  | "merge-waiting-approval"
  | "built"
  | "released"
  | "merge-failed"
  | "build-failed"
  | "release-failed";
export type RecoveryReason =
  "merge-conflict" | "build-failed" | "release-smoke-failed";

export function getReleaseTarget({ taskId, head, repository }: Target) {
  return queryValue(
    (sql) => sql<{ value: ReleaseTarget | null }[]>`
    select public.delivery_release_target(${taskId}::uuid, ${head}, ${repository}) as value`,
  );
}

export function recordReleaseStep(
  { taskId, head, repository }: Target,
  step: Step,
  run: string,
  merge: string | null,
  site: string | null = null,
) {
  return queryValue(
    (sql) => sql<{ value: boolean }[]>`
    select public.record_delivery_release_step(
      ${taskId}::uuid, ${head}, ${repository}, ${step}, ${run}, ${merge}, ${site}
    ) as value`,
  );
}

export function queueDeliveryRecovery(
  { taskId, head, repository }: Target,
  reason: RecoveryReason,
  run: string,
  diagnostic: string | null,
) {
  return queryValue(
    (sql) => sql<{ value: boolean }[]>`
    select public.queue_delivery_recovery(${taskId}::uuid, ${head}, ${repository}, ${reason}, ${run}, ${diagnostic}) as value`,
  );
}

export async function pendingDeliveryRecovery(
  taskId: string,
  repository: string,
) {
  try {
    return await queryValue(
      (sql) => sql<
        { value: { head: string; summary: string; evidence: string } | null }[]
      >`
      select public.pending_delivery_recovery(${taskId}::uuid, ${repository}) as value`,
    );
  } catch (error) {
    if (error instanceof DeliveryDatabaseError && error.code === "42883")
      return null;
    throw error;
  }
}

import type { CodeReviewProgress } from "../lib/delivery-progress.ts";
import { DeliveryDatabaseError, queryValue } from "./postgres.ts";

export type ReviewTarget = Readonly<{
  taskId: string;
  head: string;
  pr: number;
}>;
export type ReviewVerdict = "approve" | "request-changes";

export async function readCodeReviewState(taskId: string, head: string) {
  try {
    return await queryValue(
      (sql) => sql<{ value: CodeReviewProgress | null }[]>`
      select public.code_review_state(${taskId}::uuid, ${head}) as value`,
    );
  } catch (error) {
    if (error instanceof DeliveryDatabaseError && error.code === "42883")
      return null;
    throw error;
  }
}

export function reserveCodeReviewRetry(
  taskId: string,
  head: string,
  repository: string,
) {
  return queryValue(
    (sql) => sql<{ value: boolean }[]>`
    select public.reserve_code_review_retry(${taskId}::uuid, ${head}, ${repository}) as value`,
  );
}

export function claimCodeReview(
  { taskId, head, pr }: ReviewTarget,
  run: string,
) {
  return queryValue(
    (sql) => sql<{ value: boolean }[]>`
    select public.claim_code_review(${taskId}::uuid, ${head}, ${pr}::integer, ${run}) as value`,
  );
}

export function ownsCodeReview(
  { taskId, head, pr }: ReviewTarget,
  run: string,
) {
  return queryValue(
    (sql) => sql<{ value: boolean }[]>`
    select public.owns_code_review(${taskId}::uuid, ${head}, ${pr}::integer, ${run}) as value`,
  );
}

export function finishCodeReview(
  { taskId, head, pr }: ReviewTarget,
  run: string,
  verdict: ReviewVerdict | "failed",
  reviewId: number | null,
) {
  return queryValue(
    (sql) => sql<{ value: boolean }[]>`
    select public.finish_code_review(${taskId}::uuid, ${head}, ${pr}::integer, ${run}, ${verdict}, ${reviewId}::bigint) as value`,
  );
}

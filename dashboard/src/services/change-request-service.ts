import type {
  AgentScope,
  ChangeRequestContext,
} from "@ai-dflow/contracts/change-request";
import { queryValue } from "./postgres.ts";

export function getActiveChangeRequest() {
  return queryValue(
    (sql) =>
      sql<
        { value: unknown }[]
      >`select public.get_active_change_request() as value`,
  );
}

export function hasActiveTask() {
  return queryValue(
    (sql) =>
      sql<
        { value: boolean }[]
      >`select public.has_active_delivery_task() as value`,
  );
}

export function createTask(
  input: Readonly<{
    context: ChangeRequestContext;
    analysisSummary: string;
    submittedAt: string;
    analyzedAt: string;
  }>,
) {
  return queryValue(
    (sql) => sql<{ value: string }[]>`
    select public.create_delivery_task(
      ${sql.json(input.context)}::jsonb, ${input.analysisSummary},
      ${input.submittedAt}::timestamptz, ${input.analyzedAt}::timestamptz
    ) as value`,
  );
}

export function reactivateBlockedTask(taskId: string) {
  return queryValue(
    (sql) =>
      sql<
        { value: boolean }[]
      >`select public.reactivate_blocked_delivery_task(${taskId}::uuid) as value`,
  );
}

export function approveEngineerChange(taskId: string) {
  return queryValue(
    (sql) =>
      sql<
        { value: boolean }[]
      >`select public.approve_engineer_change(${taskId}::uuid) as value`,
  );
}

export function markAiReady(taskId: string, scope: AgentScope) {
  return queryValue(
    (sql) =>
      sql<
        { value: boolean }[]
      >`select public.mark_change_ai_ready(${taskId}::uuid, ${sql.json(scope)}::jsonb) as value`,
  );
}

export function claimAnalysis(visitorKey: string, claimId: string) {
  return queryValue(
    (sql) =>
      sql<
        { value: number }[]
      >`select public.claim_change_request(${visitorKey}, ${claimId}::uuid) as value`,
  );
}

export function releaseAnalysis(claimId: string) {
  return queryValue(
    (sql) =>
      sql<
        { value: unknown }[]
      >`select public.release_change_request(${claimId}::uuid) as value`,
  );
}

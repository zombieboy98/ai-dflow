import type {
  AgentScope,
  ChangeRequestContext,
} from "@ai-dflow/contracts/change-request";
import {
  canResumeDeveloper,
  developerDispatchEvents,
  developerDispatchStatus,
  type DeveloperDispatchEvent,
} from "../lib/developer-dispatch-state.ts";
import type { DeliveryProgress } from "../lib/delivery-progress.ts";
import {
  deliveryTimings,
  timedDeliveryEvents,
  type TimedDeliveryEvent,
} from "../lib/delivery-timing.ts";
import { readCodeReviewState } from "./code-review-service.ts";
import { queryValue } from "./postgres.ts";
import { readQaResumeStatus } from "./qa-run-service.ts";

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

export async function getDeliveryProgress(previousTaskId: string | null) {
  const progress = await queryValue(
    (sql) => sql<
      {
        value:
          | (Omit<DeliveryProgress, "dispatch" | "timings"> & {
              head: string | null;
              timingEvents: TimedDeliveryEvent[];
              dispatchEvent: DeveloperDispatchEvent | null;
              secondsSinceDispatch: number;
            })
          | null;
      }[]
    >`
    select (
      select jsonb_build_object(
        'taskId', t.id, 'stage', t.stage, 'readiness', r.readiness,
        'hasPullRequest', t.github_pr_number is not null, 'hasBuild', t.build_number is not null,
        'head', t.head_sha,
        'timingEvents', coalesce(timeline.events, '[]'::jsonb),
        'qa', qa.status,
        'releaseStatus', delivery_event.status,
        'dispatchEvent', dispatch.kind,
        'secondsSinceDispatch', extract(epoch from (now() - coalesce(dispatch.occurred_at, t.created_at)))
      )
      from delivery.tasks t left join delivery.change_requests r on r.task_id = t.id
      left join lateral (
        select kind, occurred_at from delivery.workflow_events
        where task_id = t.id and kind in ${sql([...developerDispatchEvents])}
        order by occurred_at desc, id desc limit 1
      ) dispatch on true
      left join lateral (
        select jsonb_agg(
          jsonb_build_object('kind', kind, 'at', occurred_at, 'head', head_sha)
          order by occurred_at, id
        ) as events
        from delivery.workflow_events
        where task_id = t.id and kind in ${sql([...timedDeliveryEvents])}
      ) timeline on true
      left join lateral (
        select case kind
          when 'qa-smoke-started' then case when occurred_at > now() - interval '20 minutes' then 'running' else 'failed' end
          when 'qa-smoke-passed' then 'smoke-passed'
          when 'qa-smoke-failed' then 'failed'
          when 'qa-acceptance-passed' then 'acceptance-passed'
          when 'qa-acceptance-failed' then 'failed'
        end as status
        from delivery.workflow_events
        where task_id = t.id and head_sha = t.head_sha
          and kind in ('qa-smoke-started', 'qa-smoke-passed', 'qa-smoke-failed',
            'qa-acceptance-passed', 'qa-acceptance-failed')
        order by id desc limit 1
      ) qa on true
      left join lateral (
        select case when kind in ('merge-waiting-approval', 'merge-failed', 'build-failed', 'release-failed') then kind end as status
        from delivery.workflow_events
        where task_id = t.id and head_sha = t.head_sha
          and kind in ('pr-merged', 'build-passed', 'merge-waiting-approval', 'merge-failed', 'build-failed', 'release-failed')
        order by id desc limit 1
      ) delivery_event on true
      where t.active_slot = 1 or (t.id = ${previousTaskId}::uuid and t.stage = 'Released')
      order by t.active_slot nulls last
      limit 1
    ) as value`,
  );
  if (!progress) return null;
  const {
    head,
    timingEvents,
    dispatchEvent,
    secondsSinceDispatch,
    ...delivery
  } = progress;
  const codeReview =
    delivery.stage === "Review" && head
      ? await readCodeReviewState(delivery.taskId, head)
      : null;
  const qaResumeStatus =
    head && (delivery.stage === "Testing" || codeReview?.status === "approved")
      ? await readQaResumeStatus(delivery.taskId, head)
      : null;
  return {
    ...delivery,
    codeReview,
    qaResume: head && qaResumeStatus ? { head, status: qaResumeStatus } : null,
    timings: deliveryTimings(timingEvents, head, { ...delivery, codeReview }),
    dispatch: developerDispatchStatus(dispatchEvent),
    canResumeDeveloper:
      delivery.stage === "Todo" &&
      delivery.readiness === "ai-ready" &&
      !delivery.hasPullRequest &&
      head === null &&
      canResumeDeveloper(dispatchEvent, secondsSinceDispatch),
  };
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

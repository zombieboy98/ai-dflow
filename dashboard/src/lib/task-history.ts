import type { Stage } from "@ai-dflow/workflow/policy";
import type { DeliveryActor } from "./delivery-actors.ts";

type EventActor =
  | "visitor"
  | "intake"
  | "maintainer"
  | "engineer"
  | "developer"
  | "reviewer"
  | "qa"
  | "workflow"
  | "github"
  | "vercel";

export type RecordedTaskEvent = Readonly<{
  id: string;
  kind: string;
  actor: EventActor;
  detail: string;
  at: string;
  evidenceUrl?: string | null;
}>;

export type TaskHistoryEvent = Readonly<{
  id: string;
  title: string;
  detail: string;
  actor: DeliveryActor;
  startedAt: string;
  endedAt: string | null;
  completed: boolean;
  ongoing?: boolean;
  evidence?: Readonly<{ label: string; url: string }>;
}>;

const eventActors: Readonly<Record<EventActor, DeliveryActor>> = {
  visitor: "visitor",
  intake: "analyst",
  maintainer: "maintainer",
  engineer: "engineer",
  developer: "developer",
  reviewer: "reviewer",
  qa: "tester",
  workflow: "system",
  github: "automation",
  vercel: "system",
};

const eventTitles: Readonly<Record<string, string>> = {
  "request-submitted": "Change requested",
  "analysis-passed": "Analysis completed",
  "requester-approved": "Requester approved the task",
  "ai-ready": "AI Ready",
  "developer-dispatch-queued": "Developer dispatch requested",
  "development-started": "Development started",
  "draft-pr-opened": "Draft pull request opened",
  "review-fixes-pushed": "Review fixes pushed",
  "code-review-approved": "Code review approved",
  "code-review-changes-requested": "Code review requested changes",
  "code-review-queued": "Code review queued",
  "code-review-started": "Code review started",
  "code-review-failed": "Code review failed",
  "qa-resume-queued": "QA resume queued",
  "qa-smoke-started": "QA smoke tests started",
  "qa-smoke-passed": "QA smoke tests passed",
  "qa-smoke-failed": "QA smoke tests failed",
  "qa-acceptance-passed": "QA acceptance criteria passed",
  "qa-acceptance-failed": "QA acceptance checks failed",
  "pr-merged": "Pull request merged",
  "build-passed": "Production build available",
  "merge-failed": "Merge failed",
  "merge-waiting-approval": "Waiting for QA approval",
  "build-failed": "Build verification failed",
  "release-failed": "Release verification failed",
  "delivery-recovery-queued": "Developer recovery queued",
};

const completedEvents = new Set([
  "request-submitted",
  "analysis-passed",
  "requester-approved",
  "task-created",
  "engineering-approved",
  "context-captured",
  "ai-ready",
  "draft-pr-opened",
  "review-fixes-pushed",
  "code-review-approved",
  "qa-smoke-passed",
  "qa-acceptance-passed",
  "pr-merged",
  "build-passed",
  "task-released",
]);

const developmentEnds = new Set([
  "draft-pr-opened",
  "review-fixes-pushed",
  "development-failed",
]);

const reviewEnds = new Set([
  "code-review-approved",
  "code-review-changes-requested",
  "code-review-failed",
]);

function verificationLink(event: RecordedTaskEvent) {
  if (!event.evidenceUrl) return undefined;
  const url = URL.parse(event.evidenceUrl);
  if (!url || url.protocol !== "https:" || url.username || url.password)
    return undefined;
  const label =
    event.kind === "task-released"
      ? "View released game"
      : url.hash.startsWith("#pullrequestreview-")
        ? "View code review"
        : event.kind === "draft-pr-opened" ||
            event.kind === "review-fixes-pushed"
          ? "View pull request"
          : event.actor === "qa" && url.pathname.includes("/artifacts/")
            ? "View QA evidence"
            : url.pathname.includes("/actions/runs/")
              ? "View workflow run"
              : event.actor === "qa"
                ? "View QA evidence"
                : "View evidence";
  return { label, url: url.href };
}

export function taskHistory(
  newestFirst: readonly RecordedTaskEvent[],
  submittedAt: string,
  stage: Stage,
): TaskHistoryEvent[] {
  let nextDeveloperBoundary: RecordedTaskEvent | undefined;
  let nextReviewBoundary: RecordedTaskEvent | undefined;
  return newestFirst.map((event) => {
    const title =
      eventTitles[event.kind] ??
      event.kind
        .replace(/-/g, " ")
        .replace(/^./, (letter) => letter.toUpperCase());
    const actor =
      event.actor === "workflow" &&
      [
        "development-started",
        "draft-pr-opened",
        "review-fixes-pushed",
      ].includes(event.kind)
        ? "developer"
        : eventActors[event.actor];
    const evidence = verificationLink(event);
    const base = {
      id: event.id,
      title,
      detail: event.detail,
      actor,
      startedAt: event.at,
      endedAt: null,
      completed: completedEvents.has(event.kind),
      ...(evidence ? { evidence } : {}),
    };
    if (event.kind === "analysis-passed") {
      return { ...base, startedAt: submittedAt, endedAt: event.at };
    }
    if (reviewEnds.has(event.kind)) nextReviewBoundary = event;
    if (event.kind === "code-review-started") {
      const next = nextReviewBoundary;
      nextReviewBoundary = event;
      if (next && reviewEnds.has(next.kind))
        return { ...base, endedAt: next.at };
      return base;
    }
    if (developmentEnds.has(event.kind)) nextDeveloperBoundary = event;
    if (event.kind !== "development-started") return base;

    const next = nextDeveloperBoundary;
    nextDeveloperBoundary = event;
    if (next && developmentEnds.has(next.kind))
      return { ...base, endedAt: next.at };
    return { ...base, ongoing: next === undefined && stage === "Doing" };
  });
}

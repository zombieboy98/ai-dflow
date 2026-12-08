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
}>;

export type TaskHistoryEvent = Readonly<{
  id: string;
  title: string;
  detail: string;
  actor: DeliveryActor;
  startedAt: string;
  endedAt: string | null;
  ongoing?: boolean;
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
  "development-started": "Development started",
  "draft-pr-opened": "Draft pull request opened",
  "review-fixes-pushed": "Review fixes pushed",
};

const developmentEnds = new Set([
  "draft-pr-opened",
  "review-fixes-pushed",
  "development-failed",
]);

export function taskHistory(
  newestFirst: readonly RecordedTaskEvent[],
  submittedAt: string,
  stage: Stage,
): TaskHistoryEvent[] {
  let nextDeveloperBoundary: RecordedTaskEvent | undefined;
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
    const base = {
      id: event.id,
      title,
      detail: event.detail,
      actor,
      startedAt: event.at,
      endedAt: null,
    };
    if (event.kind === "analysis-passed") {
      return { ...base, startedAt: submittedAt, endedAt: event.at };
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

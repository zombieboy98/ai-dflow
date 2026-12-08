import { decideAgentStart } from "@ai-dflow/workflow/policy";
import type { TaskDetails } from "../services/task-board-service";
import type { TaskHistoryEvent } from "../lib/task-history";

function sampleHistory(
  events: readonly Omit<TaskHistoryEvent, "id">[],
): TaskHistoryEvent[] {
  return events
    .map((event, index) => ({ ...event, id: String(index) }))
    .reverse();
}

export const demoTasks: readonly TaskDetails[] = [
  {
    id: 1,
    title: "Add one-step undo",
    stage: "Released",
    readiness: decideAgentStart("scoped-game-change", true, false),
    criteria: [
      "Undo restores the position, move count, and parcel state before the last move.",
      "Keyboard and touch players can use undo once per move.",
    ],
    history: sampleHistory([
      {
        title: "Approved to start",
        completed: true,
        actor: "engineer",
        startedAt: "2026-12-08T09:12:00+08:00",
        endedAt: null,
        detail: "A maintainer marked the scoped change AI Ready.",
      },
      {
        title: "Draft pull request opened",
        completed: true,
        actor: "developer",
        startedAt: "2026-12-08T09:12:05+08:00",
        endedAt: "2026-12-08T09:14:26+08:00",
        detail: "The developer submitted the first undo patch.",
      },
      {
        title: "QA failed",
        completed: false,
        actor: "tester",
        startedAt: "2026-12-08T09:15:12+08:00",
        endedAt: "2026-12-08T09:16:02+08:00",
        detail:
          "Undoing a pickup left the parcel absent from its original tile.",
      },
      {
        title: "Fix pushed",
        completed: true,
        actor: "developer",
        startedAt: "2026-12-08T09:17:05+08:00",
        endedAt: "2026-12-08T09:19:12+08:00",
        detail:
          "The developer restored parcel state as part of the undo snapshot.",
      },
      {
        title: "QA passed and review approved",
        completed: true,
        actor: "reviewer",
        startedAt: "2026-12-08T09:20:02+08:00",
        endedAt: "2026-12-08T09:21:49+08:00",
        detail:
          "The same reproduction and the regression suite passed on the new commit.",
      },
      {
        title: "Release verified",
        completed: true,
        actor: "system",
        startedAt: "2026-12-08T09:25:00+08:00",
        endedAt: "2026-12-08T09:25:12+08:00",
        detail:
          "The production game served the merged build and passed the smoke test.",
      },
    ]),
  },
  {
    id: 2,
    title: "Redesign the save format",
    stage: "Blocked",
    readiness: decideAgentStart("save-format-change", false, false),
    criteria: ["Preserve player progress across a save-format migration."],
    history: sampleHistory([
      {
        title: "Waiting for an engineer",
        completed: false,
        actor: "system",
        startedAt: "2026-12-08T09:32:00+08:00",
        endedAt: null,
        detail:
          "The proposed migration changes the shared save contract and needs an approved plan.",
      },
    ]),
  },
];

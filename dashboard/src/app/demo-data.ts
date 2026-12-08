import {
  decideAgentStart,
  type Stage,
  type StartDecision,
} from "@ai-dflow/workflow/policy";

export type DemoTask = Readonly<{
  id: number;
  title: string;
  stage: Stage;
  readiness: StartDecision;
  criteria: readonly string[];
  history: readonly { title: string; detail: string }[];
}>;

export const demoTasks: readonly DemoTask[] = [
  {
    id: 1,
    title: "Add one-step undo",
    stage: "Released",
    readiness: decideAgentStart("scoped-game-change", true, false),
    criteria: [
      "Undo restores the position, move count, and parcel state before the last move.",
      "Keyboard and touch players can use undo once per move.",
    ],
    history: [
      {
        title: "Approved to start",
        detail: "A maintainer marked the scoped change AI Ready.",
      },
      {
        title: "Draft pull request opened",
        detail: "The developer submitted the first undo patch.",
      },
      {
        title: "QA failed",
        detail:
          "Undoing a pickup left the parcel absent from its original tile.",
      },
      {
        title: "Fix pushed",
        detail:
          "The developer restored parcel state as part of the undo snapshot.",
      },
      {
        title: "QA passed and review approved",
        detail:
          "The same reproduction and the regression suite passed on the new commit.",
      },
      {
        title: "Release verified",
        detail:
          "The production game served the merged build and passed the smoke test.",
      },
    ],
  },
  {
    id: 2,
    title: "Redesign the save format",
    stage: "Blocked",
    readiness: decideAgentStart("save-format-change", false, false),
    criteria: ["Preserve player progress across a save-format migration."],
    history: [
      {
        title: "Waiting for an engineer",
        detail:
          "The proposed migration changes the shared save contract and needs an approved plan.",
      },
    ],
  },
];

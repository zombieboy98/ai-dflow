import {
  parseAgentCall,
  parseAgentOutput,
  type AgentCall,
  type AgentOutputs,
  type AgentRole,
  type AgentTask,
  type QaEvidence,
} from "@ai-dflow/contracts/agents";
import {
  assertApprovedTask,
  nextAfterQa,
  type TaskApproval,
} from "@ai-dflow/workflow/delivery";
import {
  taskReference,
  type AgentScope,
  type TaskReference,
} from "@ai-dflow/contracts/change-request";
import { isAgentWritablePath } from "@ai-dflow/workflow/policy";
import {
  isDeveloperGameTask,
  OUTSIDE_CONTEXT_REPLY,
} from "@ai-dflow/workflow/intake";
import { readFile } from "node:fs/promises";

const profiles = {
  developer: {
    skill: "pocket-courier-developer",
    tools: ["read-game-file"],
  },
  reviewer: {
    skill: "pocket-courier-reviewer",
    tools: ["read-game-file", "read-candidate-diff"],
  },
  qa: {
    skill: "pocket-courier-qa",
    tools: ["observe-candidate"],
  },
} as const satisfies Record<
  AgentRole,
  { skill: string; tools: readonly AgentCall["tool"][] }
>;

type ToolResult = string | QaEvidence;

export type DeveloperReview = Readonly<{
  head: string;
  summary: string;
  comments: readonly { path: string; body: string }[];
}>;

export type AgentAdapter = (
  request: Readonly<{
    role: AgentRole;
    task: AgentTask;
    approvedScope: AgentScope;
    head: string;
    skill: string;
    tools: readonly AgentCall["tool"][];
    writableFiles?: readonly string[];
    repair?: Exclude<QaEvidence, { outcome: "passed" }>;
    review?: DeveloperReview;
  }>,
  invoke: (call: unknown) => Promise<ToolResult>,
) => Promise<unknown>;

type BoundTools = Readonly<{
  readGameFile?: (path: string, head: string) => string | Promise<string>;
  readCandidateDiff?: (head: string) => string | Promise<string>;
  reviewLines?: ReadonlyMap<string, ReadonlySet<number>>;
  observeCandidate?: (head: string) => QaEvidence | Promise<QaEvidence>;
}>;

type RunInput = Readonly<{
  task: AgentTask;
  approval: TaskApproval;
  head: string;
  review?: DeveloperReview;
  repair?: Readonly<{
    evidence: Exclude<QaEvidence, { outcome: "passed" }>;
    priorAttempts: number;
  }>;
}>;

const objectId = /^[a-f0-9]{40}$/;

type AgentResult<Role extends AgentRole> =
  | (TaskReference &
      Readonly<{
        status: "completed";
        head: string;
        output: AgentOutputs[Role];
      }>)
  | Readonly<{
      status: "outside-context";
      reply: typeof OUTSIDE_CONTEXT_REPLY;
    }>;

export async function runAgent<Role extends AgentRole>(
  role: Role,
  { task, approval, head, repair, review }: RunInput,
  adapter: AgentAdapter,
  tools: BoundTools,
): Promise<AgentResult<Role>> {
  if (role === "developer" && !isDeveloperGameTask(task)) {
    return { status: "outside-context", reply: OUTSIDE_CONTEXT_REPLY };
  }
  assertApprovedTask(task, approval);
  const writableFiles = new Set(approval.scope.writableFiles);
  if (!objectId.test(head)) {
    throw new Error("Agent work requires an immutable head");
  }
  if (review && (role !== "developer" || review.head !== head || repair)) {
    throw new Error(
      "Review fixes require feedback for the current developer candidate",
    );
  }
  if (
    repair &&
    (role !== "developer" ||
      nextAfterQa(head, repair.evidence, repair.priorAttempts) !== "repair")
  ) {
    throw new Error(
      "Only a current, reproducible QA failure can trigger an automatic repair",
    );
  }

  const profile = profiles[role];
  const allowed = new Set<AgentCall["tool"]>(profile.tools);
  const skill = await readFile(
    new URL(`../skills/${profile.skill}/SKILL.md`, import.meta.url),
    "utf8",
  );
  const request = {
    role,
    task: { ...task, criteria: [...task.criteria] },
    approvedScope: {
      ...approval.scope,
      criteria: [...approval.scope.criteria],
      writableFiles: [...writableFiles],
    },
    head,
    skill,
    tools: [...allowed],
    ...(role === "developer" ? { writableFiles: [...writableFiles] } : {}),
    ...(repair ? { repair: { ...repair.evidence } } : {}),
    ...(review ? { review } : {}),
  };
  let active = true;
  let inFlight = false;

  try {
    const raw = await adapter(request, async (input) => {
      if (!active || inFlight) {
        throw new Error(
          "Agent tools require an active run and one call at a time",
        );
      }
      const call = parseAgentCall(input);
      if (!allowed.has(call.tool)) {
        throw new Error(`Tool forbidden for ${role}: ${call.tool}`);
      }

      inFlight = true;
      try {
        switch (call.tool) {
          case "read-game-file":
            if (tools.readGameFile && isAgentWritablePath(call.path)) {
              return await tools.readGameFile(call.path, head);
            }
            break;
          case "read-candidate-diff":
            if (tools.readCandidateDiff) {
              return await tools.readCandidateDiff(head);
            }
            break;
          case "observe-candidate":
            if (tools.observeCandidate) {
              const evidence = await tools.observeCandidate(head);
              if (evidence.head !== head) {
                throw new Error("Browser evidence belongs to a different head");
              }
              return { ...evidence };
            }
        }
        throw new Error(`Tool unavailable for this request: ${call.tool}`);
      } finally {
        inFlight = false;
      }
    });

    if (inFlight) {
      throw new Error("Agent returned while a tool was still running");
    }

    const output = parseAgentOutput[role](raw);
    if (
      "edits" in output &&
      output.edits.some(({ path }) => !writableFiles.has(path))
    ) {
      throw new Error("Agent patch touches a path outside the approved scope");
    }
    if (
      "findings" in output &&
      output.findings.some(
        ({ path, line }) => !tools.reviewLines?.get(path)?.has(line),
      )
    ) {
      throw new Error(
        "Review findings must refer to lines in the assigned diff",
      );
    }
    return { status: "completed", ...taskReference(task), head, output };
  } finally {
    active = false;
  }
}

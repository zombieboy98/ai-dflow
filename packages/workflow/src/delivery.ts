import type {
  AgentOutputs,
  AgentTask,
  QaEvidence,
} from "@ai-dflow/contracts/agents";
import {
  parseChangeContext,
  parseAgentScope,
  readinessLabels,
  requiresEngineerApproval,
  sameTaskReference,
  type AgentScope,
  type TaskReference,
  type TrackedChangeRequest,
} from "@ai-dflow/contracts/change-request";
import { assessChangeRequest } from "./intake.ts";
import {
  isAgentWritablePath,
  rejectedAgentPaths,
  type ChangedPath,
} from "./policy.ts";

export type TaskApproval = Omit<TrackedChangeRequest, "taskId">;

export function isEligibleAgentScope(scope: AgentScope): boolean {
  return (
    scope.writableFiles.length > 0 &&
    scope.writableFiles.every(isAgentWritablePath) &&
    assessChangeRequest({
      kind: "scoped-game-change",
      title: scope.summary.slice(0, 100),
      proposal: scope.summary,
      acceptance: scope.criteria.join("\n"),
    }).decision === "eligible"
  );
}

export function assertApprovedTask(
  task: AgentTask,
  approval: TaskApproval,
): asserts approval is TaskApproval & { scope: AgentScope } {
  const request = parseChangeContext(task);
  const approved = parseChangeContext(approval.request);
  if (
    !request ||
    !approved ||
    !sameTaskReference(request, approved) ||
    request.repository !== approved.repository
  ) {
    throw new Error("Approval belongs to a different task");
  }
  if (JSON.stringify(request) !== JSON.stringify(approved)) {
    throw new Error(
      "The approved task scope changed and requires fresh approval",
    );
  }
  if (requiresEngineerApproval(request.kind) && !approval.engineerApproved) {
    throw new Error(readinessLabels["needs-engineer-approval"]);
  }
  if (approval.status !== "ai-ready") {
    throw new Error(readinessLabels[approval.status]);
  }
  if (
    !approval.scope ||
    !parseAgentScope(approval.scope) ||
    !isEligibleAgentScope(approval.scope)
  ) {
    throw new Error(
      "AI Ready requires a scoped game change, acceptance criteria, and eligible files",
    );
  }
}

export type RecordedReview = TaskReference &
  Readonly<{
    head: string;
    verdict: AgentOutputs["reviewer"]["verdict"];
  }>;

export function assertApprovedPatch(
  task: AgentTask,
  approval: TaskApproval,
  changes: readonly ChangedPath[],
): void {
  assertApprovedTask(task, approval);
  const writableFiles = new Set(approval.scope.writableFiles);
  const rejected = rejectedAgentPaths(changes).concat(
    changes
      .filter(({ path }) => !writableFiles.has(path))
      .map(({ path }) => path),
  );
  if (!changes.length || rejected.length) {
    throw new Error(
      `Candidate Git tree is empty or exceeds approved scope: ${JSON.stringify([...new Set(rejected)])}`,
    );
  }
}

export function nextAfterQa(
  head: string,
  evidence: QaEvidence,
  repairAttempts: number,
) {
  if (!Number.isSafeInteger(repairAttempts) || repairAttempts < 0) {
    throw new Error("Invalid repair attempt count");
  }
  if (head !== evidence.head) {
    return "stale-evidence";
  }
  if (evidence.outcome === "passed") {
    return "passed";
  }
  if (evidence.outcome === "infrastructure-error") {
    return "retry-ci";
  }
  return repairAttempts < 2 ? "repair" : "blocked";
}

export function authorizeMerge(
  input: Readonly<{
    task: AgentTask;
    head: string;
    approval: TaskApproval;
    review: RecordedReview;
    qa: QaEvidence;
    requiredChecksHead: string | null;
  }>,
): Readonly<{ expectedHead: string }> {
  assertApprovedTask(input.task, input.approval);

  if (
    !/^[a-f0-9]{40}$/.test(input.head) ||
    !sameTaskReference(input.review, input.task) ||
    input.review.head !== input.head ||
    input.review.verdict !== "approve" ||
    input.qa.head !== input.head ||
    input.qa.outcome !== "passed" ||
    input.requiredChecksHead !== input.head
  ) {
    throw new Error(
      "Merge requires approval, passing QA, and required checks on the current head",
    );
  }

  return { expectedHead: input.head };
}

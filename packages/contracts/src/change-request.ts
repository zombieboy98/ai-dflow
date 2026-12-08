import { changeRequestKinds, type ChangeRequestKind } from "./intake.ts";

export const readinessLabels = {
  "needs-triage": "Needs Triage",
  "needs-engineer-approval": "Needs Engineer Approval",
  "needs-ai-ready": "Needs AI Ready",
  "ai-ready": "AI Ready",
} as const;

export type RequestReadiness = keyof typeof readinessLabels;

export const playerRole = "Pocket Courier player" as const;

export type UserStory = Readonly<{
  asA: typeof playerRole;
  iWant: string;
  soThat: string;
}>;

type ChangeRequestFields = Readonly<{
  repository: string;
  title: string;
  proposal: string;
  kind: Exclude<ChangeRequestKind, "unsure">;
  criteria: readonly string[];
}>;

export type StoryChangeRequest = ChangeRequestFields &
  Readonly<{
    version: 2;
    issue: number;
    story: UserStory;
    requesterApprovedAt: string;
  }>;
export type ChatChangeRequest = Omit<StoryChangeRequest, "version" | "issue"> &
  Readonly<{ version: 3; issue: null; taskId: string }>;
export type ChangeRequestContext =
  | (ChangeRequestFields & Readonly<{ version: 1; issue: number }>)
  | StoryChangeRequest
  | ChatChangeRequest;

export type TaskReference =
  Readonly<{ issue: number }> | Readonly<{ issue: null; taskId: string }>;

export function taskReference(request: ChangeRequestContext): TaskReference {
  return request.version === 3
    ? { issue: null, taskId: request.taskId }
    : { issue: request.issue };
}

export function sameTaskReference(
  left: TaskReference,
  right: TaskReference,
): boolean {
  return left.issue === null
    ? right.issue === null && left.taskId === right.taskId
    : left.issue === right.issue;
}

export type AgentScope = Readonly<{
  summary: string;
  criteria: readonly string[];
  writableFiles: readonly string[];
}>;

export function requiresEngineerApproval(
  kind: ChangeRequestContext["kind"],
): boolean {
  return kind !== "scoped-game-change";
}

export type TrackedChangeRequest = Readonly<{
  taskId: string;
  status: RequestReadiness;
  request: ChangeRequestContext;
  scope: AgentScope | null;
  engineerApproved: boolean;
}>;

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null;
}

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

export function isTaskId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)
  );
}

function stringList(value: unknown): string[] | null {
  return Array.isArray(value) && value.length > 0 && value.every(nonempty)
    ? value.map((item) => item.trim())
    : null;
}

export function parseChangeContext(
  value: unknown,
): ChangeRequestContext | null {
  const data = asRecord(value);
  if (!data) return null;
  const { version, repository, issue, taskId, title, proposal, kind } = data;
  const criteria = stringList(data["criteria"]);
  if (
    (version !== 1 && version !== 2 && version !== 3) ||
    typeof repository !== "string" ||
    !/^[\w.-]+\/[\w.-]+$/.test(repository) ||
    !nonempty(title) ||
    !nonempty(proposal) ||
    !criteria ||
    typeof kind !== "string" ||
    kind === "unsure" ||
    !Object.hasOwn(changeRequestKinds, kind)
  )
    return null;
  const context = {
    repository,
    title: title.trim(),
    proposal: proposal.trim(),
    kind: kind as ChangeRequestContext["kind"],
    criteria,
  };
  const identity =
    version === 3
      ? issue === null &&
        isTaskId(taskId) &&
        ({ version, issue, taskId } as const)
      : typeof issue === "number" &&
        Number.isSafeInteger(issue) &&
        issue > 0 &&
        ({ version, issue } as const);
  if (!identity) return null;
  if (identity.version === 1)
    return { ...context, version: 1, issue: identity.issue };
  const story = asRecord(data["story"]);
  const requesterApprovedAt = data["requesterApprovedAt"];
  if (
    story?.["asA"] !== playerRole ||
    story["iWant"] !== context.proposal ||
    !nonempty(story["soThat"]) ||
    typeof requesterApprovedAt !== "string" ||
    !Number.isFinite(Date.parse(requesterApprovedAt))
  )
    return null;
  const approved = {
    ...context,
    story: {
      asA: playerRole,
      iWant: context.proposal,
      soThat: story["soThat"].trim(),
    },
    requesterApprovedAt,
  };
  return identity.version === 3
    ? { ...approved, ...identity }
    : { ...approved, version: 2, issue: identity.issue };
}

export function parseAgentScope(value: unknown): AgentScope | null {
  const data = asRecord(value);
  if (!data) return null;
  const { summary } = data;
  const criteria = stringList(data["criteria"]);
  const writableFiles = stringList(data["writableFiles"]);
  if (
    !nonempty(summary) ||
    !criteria ||
    !writableFiles ||
    new Set(writableFiles).size !== writableFiles.length
  )
    return null;
  return { summary: summary.trim(), criteria, writableFiles };
}

export function parseTrackedChangeRequest(
  value: unknown,
): TrackedChangeRequest | null {
  const data = asRecord(value);
  if (!data) return null;
  const { taskId, status, engineerApproved } = data;
  const request = parseChangeContext(data["request"]);
  const scope = parseAgentScope(data["scope"]);
  if (
    !isTaskId(taskId) ||
    typeof status !== "string" ||
    !Object.hasOwn(readinessLabels, status) ||
    typeof engineerApproved !== "boolean" ||
    !request ||
    (request.version === 3 && request.taskId !== taskId) ||
    (status === "ai-ready" ? !scope : data["scope"] !== null) ||
    ((status === "needs-ai-ready" || status === "ai-ready") &&
      requiresEngineerApproval(request.kind) &&
      !engineerApproved)
  )
    return null;
  return {
    taskId,
    status: status as RequestReadiness,
    request,
    scope,
    engineerApproved,
  };
}

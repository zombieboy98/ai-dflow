import type { StoryChangeRequest } from "./change-request.ts";

export const DECLINED_CHANGE_REPLY = "You are not authorized for that request.";
export const ACTIVE_CHANGE_REPLY =
  "A change is still in progress. We only process one task at a time.";
export const changeChatMessageLimit = 500;

export const changeRequestLimits = {
  title: 100,
  proposal: 400,
  benefit: 140,
  acceptance: 250,
} as const;

export const changeRequestKinds = {
  "scoped-game-change": "Small game change or bug fix",
  "new-dependency": "New dependency",
  "major-refactor": "Major game refactor",
  "architecture-change": "Architecture change",
  "save-format-change": "Save-format change",
  unsure: "Unsure",
} as const;

export type ChangeRequestKind = keyof typeof changeRequestKinds;
export type EngineerChangeKind = Exclude<
  ChangeRequestKind,
  "unsure" | "scoped-game-change"
>;

export type ChangeRequest = Readonly<{
  kind: ChangeRequestKind;
  title: string;
  proposal: string;
  benefit?: string;
  acceptance: string;
}>;

type AssessmentDetails = Readonly<{
  message: string;
  reasons: readonly string[];
}>;

export type IntakeAssessment = AssessmentDetails &
  (
    | Readonly<{ decision: "eligible"; kind: "scoped-game-change" }>
    | Readonly<{
        decision: "needs-engineer";
        kind: EngineerChangeKind;
      }>
    | Readonly<{ decision: "needs-details" | "outside-scope"; kind?: never }>
  );

export type AcceptedChangeRequest = Omit<
  StoryChangeRequest,
  "repository" | "issue" | "requesterApprovedAt"
> &
  Readonly<{
    readiness: "needs-ai-ready" | "needs-engineer-approval";
    analysisSummary: string;
  }>;

export type ChangeRequestDecision = false | AcceptedChangeRequest;

export type IntakeResponse =
  | false
  | (AcceptedChangeRequest & Readonly<{ draftToken: string }>)
  | Readonly<{
      status: "saved";
      taskId: string;
      readiness: "ai-ready" | "needs-engineer-approval";
    }>
  | Readonly<{
      status: "follow-up";
      message: string;
      conversationToken?: string;
    }>
  | Readonly<{ status: "expired"; message: string }>
  | Readonly<{ status: "limited"; message: string; retryAfter: number }>
  | Readonly<{ status: "busy"; message: string }>
  | Readonly<{ status: "error"; message: string }>;

export function parseChangeRequest(value: unknown): ChangeRequest | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const fields: Record<string, unknown> = Object.fromEntries(
    Object.entries(value),
  );
  const { kind, title, proposal, benefit, acceptance } = fields;
  if (
    Object.keys(fields).some(
      (key) => key !== "kind" && !Object.hasOwn(changeRequestLimits, key),
    ) ||
    typeof kind !== "string" ||
    !Object.hasOwn(changeRequestKinds, kind) ||
    typeof title !== "string" ||
    title.length > changeRequestLimits.title ||
    typeof proposal !== "string" ||
    proposal.length > changeRequestLimits.proposal ||
    (benefit !== undefined &&
      (typeof benefit !== "string" ||
        benefit.length > changeRequestLimits.benefit)) ||
    typeof acceptance !== "string" ||
    acceptance.length > changeRequestLimits.acceptance
  ) {
    return null;
  }

  return {
    kind: kind as ChangeRequestKind,
    title: title.trim(),
    proposal: proposal.trim(),
    ...(typeof benefit === "string" ? { benefit: benefit.trim() } : {}),
    acceptance: acceptance.trim(),
  };
}

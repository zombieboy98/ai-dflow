export const changeRequestLimits = {
  title: 100,
  proposal: 400,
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

export type ChangeRequest = Readonly<{
  kind: ChangeRequestKind;
  title: string;
  proposal: string;
  acceptance: string;
}>;

export type IntakeDecision =
  "eligible" | "needs-details" | "needs-engineer" | "outside-scope";

export type IntakeAssessment = Readonly<{
  decision: IntakeDecision;
  message: string;
  reasons: readonly string[];
  kind?: Exclude<ChangeRequestKind, "unsure">;
}>;

export type IntakeResponse =
  | Readonly<{
      status: "assessed";
      assessment: IntakeAssessment;
      issueUrl?: string;
    }>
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
  const { kind, title, proposal, acceptance } = fields;
  if (
    Object.keys(fields).length !== 4 ||
    typeof kind !== "string" ||
    !Object.hasOwn(changeRequestKinds, kind) ||
    typeof title !== "string" ||
    title.length > changeRequestLimits.title ||
    typeof proposal !== "string" ||
    proposal.length > changeRequestLimits.proposal ||
    typeof acceptance !== "string" ||
    acceptance.length > changeRequestLimits.acceptance
  ) {
    return null;
  }

  return {
    kind: kind as ChangeRequestKind,
    title: title.trim(),
    proposal: proposal.trim(),
    acceptance: acceptance.trim(),
  };
}

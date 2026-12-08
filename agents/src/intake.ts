import {
  parseChangeRequest,
  type AcceptedChangeRequest,
  type ChangeRequest,
  type EngineerChangeKind,
} from "@ai-dflow/contracts/intake";
import {
  assessChangeRequest,
  continueChangeRequest,
  engineerKindForText,
  handleChangeRequest,
  isOutsideChangeChat,
  reviseChangeRequest,
  reviseCourierColor,
} from "@ai-dflow/workflow/intake";

export type IntakeConversation = Readonly<{
  proposal: string;
  question: string;
  engineerKind: EngineerChangeKind | null;
}>;

export type IntakeAgentInput = Readonly<{
  message: string;
  conversation: IntakeConversation | null;
  draft: ChangeRequest | null;
}>;

export type IntakeAgentDecision =
  | Readonly<{ outcome: "unauthorized" }>
  | Readonly<{ outcome: "follow-up"; question: string; proposal: string }>
  | Readonly<{ outcome: "draft"; request: ChangeRequest }>;

export interface IntakeAgent {
  analyze(input: IntakeAgentInput): Promise<IntakeAgentDecision>;
}

export class IntakeQuotaError extends Error {
  constructor() {
    super("The intake model provider has exhausted its API quota");
  }
}

type IntakeResult =
  | false
  | Readonly<{ conversation: IntakeConversation }>
  | Readonly<{ request: ChangeRequest; decision: AcceptedChangeRequest }>;

const revisionQuestion =
  "What should I update? You can change the proposed behavior or add a result for a player to check.";
const detailQuestion =
  "What should change in Pocket Courier, and what result should a player be able to verify?";

const unauthorized = { outcome: "unauthorized" } as const;

export const rulesIntakeAgent: IntakeAgent = {
  analyze({ message, conversation, draft }) {
    if (draft) {
      const request = reviseChangeRequest(draft, message);
      return Promise.resolve(
        request
          ? { outcome: "draft", request }
          : {
              outcome: "follow-up",
              question: revisionQuestion,
              proposal: draft.proposal,
            },
      );
    }
    const turn = continueChangeRequest(conversation?.proposal ?? "", message);
    return Promise.resolve(
      !turn
        ? unauthorized
        : "question" in turn
          ? {
              outcome: "follow-up",
              question: turn.question,
              proposal: turn.proposal,
            }
          : { outcome: "draft", request: turn.request },
    );
  },
};

export async function analyzeIntake(
  agent: IntakeAgent,
  input: IntakeAgentInput,
): Promise<IntakeResult> {
  if (isOutsideChangeChat(input.message)) return false;

  const colorRevision =
    input.draft && reviseCourierColor(input.draft, input.message);
  const reply = colorRevision
    ? { outcome: "draft" as const, request: colorRevision }
    : await agent.analyze(input);
  if (reply.outcome === "unauthorized") return false;

  const draftKind = input.draft?.kind;
  const engineerKind =
    input.conversation?.engineerKind ??
    (draftKind && draftKind !== "unsure" && draftKind !== "scoped-game-change"
      ? draftKind
      : undefined) ??
    engineerKindForText(input.message);

  if (reply.outcome === "follow-up") {
    if (isOutsideChangeChat(reply.proposal)) return false;
    return {
      conversation: {
        proposal: reply.proposal,
        question: reply.question,
        engineerKind:
          engineerKind ?? engineerKindForText(reply.proposal) ?? null,
      },
    };
  }

  const request = parseChangeRequest({
    ...reply.request,
    kind: engineerKind ?? reply.request.kind,
  });
  if (!request) return false;
  const assessment = assessChangeRequest(request);
  if (assessment.decision === "outside-scope") return false;
  const decision = handleChangeRequest(request);
  if (!decision) {
    return {
      conversation: {
        proposal: request.proposal,
        question: detailQuestion,
        engineerKind:
          engineerKind ?? engineerKindForText(request.proposal) ?? null,
      },
    };
  }
  return { request: { ...request, kind: decision.kind }, decision };
}

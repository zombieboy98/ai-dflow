import { analyzeIntake, IntakeQuotaError } from "@ai-dflow/agents/intake";
import {
  asRecord,
  isTaskId,
  type ChatChangeRequest,
} from "@ai-dflow/contracts/change-request";
import {
  ACTIVE_CHANGE_REPLY,
  changeChatMessageLimit,
  type AcceptedChangeRequest,
  type IntakeResponse,
} from "@ai-dflow/contracts/intake";
import { after } from "next/server";
import { dispatchDeveloperTask } from "../../../services/developer-dispatch";
import { handleChangeRequest } from "@ai-dflow/workflow/intake";
import {
  newRequestMetadata,
  readConversation,
  readDraft,
  sealConversation,
  sealDraft,
} from "../../../lib/change-draft";
import {
  claimChangeRequest,
  readDeliveryProgress,
} from "../../../lib/change-request-limit";
import { createTask } from "../../../services/change-request-service";
import { DeliveryDatabaseError } from "../../../services/postgres";
import { getGitHubRepository } from "../../../lib/github-repository";
import { intakeAgent } from "../../../lib/intake-agent";

const maxBodySize = 8192;

export async function GET(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  try {
    const previous = new URL(request.url).searchParams.get("previous");
    const progress = await readDeliveryProgress(
      isTaskId(previous) ? previous : null,
    );
    return Response.json(
      { active: progress !== null && progress.stage !== "Released", progress },
      { headers },
    );
  } catch {
    return Response.json({ active: null }, { status: 503, headers });
  }
}

function respond(result: IntakeResponse, status: number) {
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (result && "status" in result && result.status === "limited") {
    headers.set("Retry-After", String(result.retryAfter));
  }
  return Response.json(result, { status, headers });
}

async function readRequest(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) {
    return null;
  }

  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        return JSON.parse(text + decoder.decode()) as unknown;
      }
      bytes += chunk.value.byteLength;
      if (bytes > maxBodySize) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function chatMessage(value: unknown): string | null {
  return typeof value === "string" && value.length <= changeChatMessageLimit
    ? value.trim() || null
    : null;
}

async function saveDraft(
  draft: NonNullable<ReturnType<typeof readDraft>>,
  decision: AcceptedChangeRequest,
) {
  const repository = getGitHubRepository();
  if (!repository) {
    return respond(
      {
        status: "error",
        message: "Connect a GitHub repository before saving tasks.",
      },
      503,
    );
  }
  const context: ChatChangeRequest = {
    version: 3,
    issue: null,
    repository: repository.pathname.replace(/^\/|\/$/g, "").toLowerCase(),
    taskId: draft.metadata.taskId,
    title: decision.title,
    proposal: decision.proposal,
    kind: decision.kind,
    criteria: decision.criteria,
    story: decision.story,
    requesterApprovedAt: new Date().toISOString(),
  };
  const id = await createTask({
    context: context,
    analysisSummary: decision.analysisSummary,
    submittedAt: new Date(draft.metadata.submittedAt).toISOString(),
    analyzedAt: new Date(draft.analyzedAt).toISOString(),
  });
  if (id !== context.taskId)
    throw new Error("Task creation returned a different ID");
  const readiness =
    decision.readiness === "needs-engineer-approval"
      ? decision.readiness
      : "ai-ready";
  if (readiness === "ai-ready")
    after(async () => {
      await dispatchDeveloperTask(id);
    });
  return respond({ status: "saved", taskId: id, readiness }, 200);
}

export async function POST(request: Request) {
  if (
    request.headers.get("sec-fetch-site") === "cross-site" ||
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
      "application/json"
  ) {
    return respond(
      {
        status: "error",
        message: "Submit the request from the dashboard.",
      },
      415,
    );
  }

  const input = await readRequest(request);
  const data = asRecord(input);
  const action = data?.["action"];
  const message = chatMessage(data?.["message"]);
  try {
    if (action !== "chat" && action !== "revise" && action !== "confirm")
      return respond(false, 400);
    const draftToken =
      action !== "chat" && typeof data?.["draftToken"] === "string"
        ? data["draftToken"]
        : undefined;
    const draft = draftToken ? readDraft(draftToken) : null;
    if (action !== "chat" && !draft) {
      return respond(
        {
          status: "expired",
          message: "This draft has expired. Start a new request to continue.",
        },
        400,
      );
    }
    if (action === "confirm" && draft) {
      const decision = handleChangeRequest(draft.request);
      return decision ? await saveDraft(draft, decision) : respond(false, 200);
    }
    if (!message) return respond(false, 400);

    const rawConversation = data?.["conversationToken"];
    const conversationToken =
      typeof rawConversation === "string" ? rawConversation : undefined;
    const continuation = conversationToken
      ? readConversation(conversationToken, draftToken)
      : null;
    if (rawConversation !== undefined && !continuation) {
      return respond(
        {
          status: "expired",
          message:
            "This conversation has expired. Start a new request to continue.",
        },
        400,
      );
    }

    const claim = await claimChangeRequest(
      request.headers,
      conversationToken ?? draftToken,
    );
    if (claim.status === "busy") {
      return respond(
        {
          status: "busy",
          message: ACTIVE_CHANGE_REPLY,
        },
        409,
      );
    }
    if (claim.status === "limited") {
      const { retryAfter } = claim;
      return respond(
        {
          status: "limited",
          message: `Please wait ${retryAfter} second${retryAfter === 1 ? "" : "s"} before sending another change request.`,
          retryAfter,
        },
        429,
      );
    }

    try {
      const turn = await analyzeIntake(intakeAgent(), {
        message,
        conversation: continuation?.conversation ?? null,
        draft: draft?.request ?? null,
      });
      if (!turn) return respond(false, 200);
      const metadata =
        draft?.metadata ?? continuation?.metadata ?? newRequestMetadata();
      if ("conversation" in turn) {
        return respond(
          {
            status: "follow-up",
            message: turn.conversation.question,
            conversationToken: sealConversation(
              turn.conversation,
              metadata,
              draftToken,
            ),
          },
          200,
        );
      }
      return respond(
        { ...turn.decision, draftToken: sealDraft(turn.request, metadata) },
        200,
      );
    } finally {
      await claim.release();
    }
  } catch (error) {
    if (error instanceof IntakeQuotaError) {
      return respond(
        {
          status: "error",
          message:
            "AI intake is unavailable. The maintainer needs to check the model provider’s credits or spending limit.",
        },
        503,
      );
    }
    if (
      error instanceof DeliveryDatabaseError &&
      (error.code === "23505" || error.code === "55P03")
    ) {
      return respond(
        {
          status: "busy",
          message: ACTIVE_CHANGE_REPLY,
        },
        409,
      );
    }
    if (
      error instanceof DeliveryDatabaseError &&
      error.code === "22023" &&
      action === "confirm"
    ) {
      return respond(
        {
          status: "error",
          message:
            "This draft could not be saved. Reopen your draft and try again.",
        },
        409,
      );
    }
    return respond(
      {
        status: "error",
        message:
          action === "confirm"
            ? "The task could not be saved. Try again in a moment."
            : "Change request intake is temporarily unavailable. Try again later.",
      },
      503,
    );
  }
}

import {
  parseChangeRequest,
  type IntakeResponse,
} from "@ai-dflow/contracts/intake";
import { assessChangeRequest } from "@ai-dflow/workflow/intake";
import { changeIssueUrl } from "../../../lib/change-issue-url";
import { claimChangeRequest } from "../../../lib/change-request-limit";

const maxBodySize = 8192;

function respond(result: IntakeResponse, status: number) {
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (result.status === "limited") {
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

export async function POST(request: Request) {
  if (
    request.headers.get("sec-fetch-site") === "cross-site" ||
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
      "application/json"
  ) {
    return respond(
      {
        status: "error",
        message: "Submit the request from the dashboard form.",
      },
      415,
    );
  }

  const change = parseChangeRequest(await readRequest(request));
  if (!change) {
    return respond(
      {
        status: "error",
        message:
          "The request could not be read. Check the form fields and character limits.",
      },
      400,
    );
  }

  try {
    const claim = await claimChangeRequest(request.headers);
    if (claim.status === "busy") {
      return respond(
        {
          status: "busy",
          message:
            "Another change request is being checked. Try again when the flow is waiting.",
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
      const assessment = assessChangeRequest(change);
      const issueUrl = assessment.kind ? changeIssueUrl(change) : null;
      return respond(
        { status: "assessed", assessment, ...(issueUrl ? { issueUrl } : {}) },
        200,
      );
    } finally {
      await claim.release();
    }
  } catch {
    return respond(
      {
        status: "error",
        message:
          "Change request intake is temporarily unavailable. Try again later.",
      },
      503,
    );
  }
}

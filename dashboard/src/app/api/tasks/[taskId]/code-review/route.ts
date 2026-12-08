import { isTaskId } from "@ai-dflow/contracts/change-request";
import { getGitHubRepository } from "../../../../../lib/github-repository";
import { reserveCodeReviewRetry } from "../../../../../services/code-review-service";
import { requestCodeReviewWorkflow } from "../../../../../services/developer-dispatch";

const headers = { "Cache-Control": "no-store" };

export async function POST(
  request: Request,
  { params }: Readonly<{ params: Promise<{ taskId: string }> }>,
) {
  const url = new URL(request.url);
  const { taskId } = await params;
  const head = url.searchParams.get("head");
  if (
    request.headers.get("origin") !== url.origin ||
    !isTaskId(taskId) ||
    !head ||
    !/^[a-f0-9]{40}$/.test(head)
  ) {
    return Response.json(
      { message: "Invalid code review request." },
      { headers, status: 400 },
    );
  }

  try {
    const repository = getGitHubRepository()
      ?.pathname.replace(/^\/|\/$/g, "")
      .toLowerCase();
    if (!repository) throw new Error("GitHub repository is missing");
    if (!(await reserveCodeReviewRetry(taskId, head, repository))) {
      return Response.json(
        { message: "This commit is not waiting for a review retry." },
        { headers, status: 409 },
      );
    }
    await requestCodeReviewWorkflow(repository, taskId, head);
    return Response.json(
      { message: "Code review queued." },
      { headers, status: 202 },
    );
  } catch {
    return Response.json(
      { message: "GitHub could not start code review. Try again in a minute." },
      { headers, status: 503 },
    );
  }
}

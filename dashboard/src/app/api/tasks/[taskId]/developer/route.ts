import { isTaskId } from "@ai-dflow/contracts/change-request";
import { dispatchDeveloperTask } from "../../../../../services/developer-dispatch";

const headers = { "Cache-Control": "no-store" };

export async function POST(
  request: Request,
  { params }: Readonly<{ params: Promise<{ taskId: string }> }>,
) {
  const { taskId } = await params;
  if (
    !isTaskId(taskId) ||
    request.headers.get("origin") !== new URL(request.url).origin
  ) {
    return Response.json(
      { message: "Invalid Developer Agent request." },
      { headers, status: 400 },
    );
  }
  const result = await dispatchDeveloperTask(taskId, "resume");
  if (result === "not-eligible") {
    return Response.json(
      {
        message:
          "This task is no longer ready to resume. Check its current status.",
      },
      { headers, status: 409 },
    );
  }
  if (result === "dispatch-failed") {
    return Response.json(
      {
        message:
          "GitHub could not queue the Developer Agent. Check the dispatch configuration and try again in a minute.",
      },
      { headers, status: 503 },
    );
  }
  return Response.json(
    { message: "Developer Agent queued." },
    { headers, status: 202 },
  );
}

import { isTaskId } from "@ai-dflow/contracts/change-request";
import { isEngineer } from "../../../../../lib/engineer-session";
import { getGitHubRepository } from "../../../../../lib/github-repository";
import { requestQaWorkflow } from "../../../../../services/developer-dispatch";
import {
  linkQaResumeRun,
  releaseQaResume,
  reserveQaResume,
} from "../../../../../services/qa-run-service";

const headers = { "Cache-Control": "no-store" };

export async function POST(
  request: Request,
  { params }: Readonly<{ params: Promise<{ taskId: string }> }>,
) {
  const url = new URL(request.url);
  const { taskId } = await params;
  const head = url.searchParams.get("head");
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (
    !host ||
    origin !== `${url.protocol}//${host}` ||
    !isTaskId(taskId) ||
    !head ||
    !/^[a-f0-9]{40}$/.test(head)
  )
    return Response.json(
      { message: "Invalid QA resume request." },
      { headers, status: 400 },
    );
  if (!(await isEngineer()))
    return Response.json(
      { message: "Sign in as an engineer to resume QA." },
      { headers, status: 403 },
    );

  const repository = getGitHubRepository()
    ?.pathname.replace(/^\/|\/$/g, "")
    .toLowerCase();
  let reservation: string | null = null;
  try {
    if (!repository) throw new Error("GitHub repository is missing");
    reservation = await reserveQaResume(taskId, head, repository);
    if (!reservation)
      return Response.json(
        {
          message:
            "QA is running, queued, or no longer eligible for this commit.",
        },
        { headers, status: 409 },
      );
    const runUrl = await requestQaWorkflow(repository, taskId, head);
    if (runUrl)
      await linkQaResumeRun(taskId, reservation, runUrl).catch(() => undefined);
    return Response.json({ message: "QA queued." }, { headers, status: 202 });
  } catch {
    if (reservation)
      await releaseQaResume(taskId, reservation).catch(() => undefined);
    return Response.json(
      { message: "GitHub could not resume QA. Try again shortly." },
      { headers, status: 503 },
    );
  }
}

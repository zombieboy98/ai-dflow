import { getGitHubRepository } from "../lib/github-repository.ts";
import { asRecord } from "@ai-dflow/contracts/change-request";
import {
  recordDeveloperDispatch,
  reserveDeveloperDispatch,
} from "./developer-dispatch-service.ts";
import { githubRequest, requestInstallationToken } from "./github-app.ts";

export async function dispatchDeveloperTask(
  taskId: string,
  mode: "initial" | "resume" = "initial",
) {
  let reservation: string | null = null;
  let runUrl: string | null;
  try {
    const configured = getGitHubRepository();
    if (!configured) throw new Error("GitHub repository is missing");
    const repository = configured.pathname
      .replace(/^\/|\/$/g, "")
      .toLowerCase();
    reservation = await reserveDeveloperDispatch(taskId, repository, mode);
    if (!reservation) return "not-eligible";
    runUrl = await requestDeveloperWorkflow(
      repository,
      taskId,
      dispatchCredentials(),
    );
  } catch (error) {
    console.error(
      "Developer workflow dispatch failed",
      error instanceof Error ? error.message : "Unknown error",
    );
    if (reservation)
      await recordDeveloperDispatch(taskId, reservation, false).catch(
        () => undefined,
      );
    return "dispatch-failed";
  }

  await recordDeveloperDispatch(taskId, reservation, true, runUrl).catch(() => {
    console.error(
      "GitHub accepted the Developer workflow, but its dispatch event could not be saved",
    );
  });
  return "queued";
}

function dispatchCredentials() {
  const appId = process.env["DEV_DISPATCH_APP_ID"]?.trim();
  const installationId = process.env["DEV_DISPATCH_INSTALLATION_ID"]?.trim();
  const privateKey = process.env["DEV_DISPATCH_PRIVATE_KEY"]?.trim();
  if (!appId || !installationId || !privateKey) {
    throw new Error("Workflow dispatch credentials are missing");
  }
  return { appId, installationId, privateKey };
}

export async function requestDeveloperWorkflow(
  repository: string,
  taskId: string,
  credentials: Parameters<typeof requestInstallationToken>[1],
  send: typeof fetch = fetch,
) {
  const response = await dispatchWorkflow(
    repository,
    "developer.yml",
    { task_id: taskId },
    credentials,
    send,
  );
  return workflowRunUrl(response, repository);
}

async function workflowRunUrl(response: Response, repository: string) {
  if (response.status !== 200) return null;
  const body: unknown = await response.json().catch(() => null);
  const runId = asRecord(body)?.["workflow_run_id"];
  return typeof runId === "number" && Number.isSafeInteger(runId) && runId > 0
    ? `https://github.com/${repository}/actions/runs/${runId}`
    : null;
}

export function requestCodeReviewWorkflow(
  repository: string,
  taskId: string,
  head: string,
) {
  return dispatchWorkflow(
    repository,
    "code-reviewer.yml",
    { task_id: taskId, head },
    dispatchCredentials(),
  );
}

export async function requestQaWorkflow(
  repository: string,
  taskId: string,
  head: string,
) {
  const response = await dispatchWorkflow(
    repository,
    "qa.yml",
    { task_id: taskId, head },
    dispatchCredentials(),
  );
  return workflowRunUrl(response, repository);
}

async function dispatchWorkflow(
  repository: string,
  workflow: "developer.yml" | "code-reviewer.yml" | "qa.yml",
  inputs: Readonly<Record<string, string>>,
  credentials: Parameters<typeof requestInstallationToken>[1],
  send: typeof fetch = fetch,
) {
  const token = await requestInstallationToken(
    repository,
    credentials,
    { actions: "write" },
    send,
  );
  return githubRequest(
    `repos/${repository}/actions/workflows/${workflow}/dispatches`,
    token,
    { ref: "main", inputs },
    send,
  );
}

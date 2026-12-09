import { getGitHubRepository } from "../lib/github-repository.ts";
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
  try {
    const configured = getGitHubRepository();
    if (!configured) throw new Error("GitHub repository is missing");
    const repository = configured.pathname
      .replace(/^\/|\/$/g, "")
      .toLowerCase();
    reservation = await reserveDeveloperDispatch(taskId, repository, mode);
    if (!reservation) return "not-eligible";
    await requestDeveloperWorkflow(repository, taskId, dispatchCredentials());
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

  await recordDeveloperDispatch(taskId, reservation, true).catch(() => {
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

export function requestDeveloperWorkflow(
  repository: string,
  taskId: string,
  credentials: Parameters<typeof requestInstallationToken>[1],
  send: typeof fetch = fetch,
) {
  return dispatchWorkflow(
    repository,
    "developer.yml",
    { task_id: taskId },
    credentials,
    send,
  );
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

async function dispatchWorkflow(
  repository: string,
  workflow: "developer.yml" | "code-reviewer.yml",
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
  await githubRequest(
    `repos/${repository}/actions/workflows/${workflow}/dispatches`,
    token,
    { ref: "main", inputs },
    send,
  );
}

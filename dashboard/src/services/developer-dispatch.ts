import { getGitHubRepository } from "../lib/github-repository.ts";
import { queryValue } from "./postgres.ts";
import { githubRequest, requestInstallationToken } from "./github-app.ts";

export async function dispatchDeveloperTask(taskId: string) {
  try {
    const configured = getGitHubRepository();
    if (!configured) return;
    const repository = configured.pathname
      .replace(/^\/|\/$/g, "")
      .toLowerCase();
    const eligible = await queryValue(
      (sql) => sql<{ value: boolean }[]>`
      select exists (
        select 1 from delivery.tasks t
        join delivery.change_requests r on r.task_id = t.id
        where t.id = ${taskId}::uuid and t.active_slot = 1
          and t.github_repository = ${repository} and t.stage = 'Todo'
          and t.github_pr_number is null and r.readiness = 'ai-ready'
          and not exists (
            select 1 from delivery.workflow_events e
            where e.task_id = t.id and e.kind = 'developer-dispatched'
          )
      ) as value`,
    );
    if (!eligible) return;
    await requestDeveloperWorkflow(repository, taskId, dispatchCredentials());
  } catch (error) {
    console.error(
      "Developer workflow dispatch failed",
      error instanceof Error ? error.message : "Unknown error",
    );
    await recordDispatch(taskId, false).catch(() => undefined);
    return;
  }
  await recordDispatch(taskId, true).catch(() => {
    console.error(
      "GitHub accepted the Developer workflow, but its dispatch event could not be saved",
    );
  });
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

function recordDispatch(taskId: string, sent: boolean) {
  const kind = sent ? "developer-dispatched" : "developer-dispatch-failed";
  const summary = sent
    ? "GitHub Actions accepted the Developer workflow dispatch."
    : "GitHub Actions could not be started automatically. An engineer can run the workflow manually.";
  return queryValue(
    (sql) => sql<{ value: boolean }[]>`
    with event as (
      insert into delivery.workflow_events (task_id, kind, actor, summary, source_event_key)
      select id, ${kind}, 'workflow', ${summary}, ${kind}
      from delivery.tasks where id = ${taskId}::uuid and active_slot = 1
      on conflict (task_id, source_event_key) do nothing
      returning id
    )
    select exists (select 1 from event) as value`,
  );
}

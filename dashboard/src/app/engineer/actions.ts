"use server";

import { isTaskId, parseAgentScope } from "@ai-dflow/contracts/change-request";
import { ACTIVE_CHANGE_REPLY } from "@ai-dflow/contracts/intake";
import { isEligibleAgentScope } from "@ai-dflow/workflow/delivery";
import { splitCriteria } from "@ai-dflow/workflow/intake";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { dispatchDeveloperTask } from "../../services/developer-dispatch";
import * as changeRequests from "../../services/change-request-service";
import { DeliveryDatabaseError } from "../../services/postgres";
import {
  closeEngineerSession,
  isEngineer,
  openEngineerSession,
} from "../../lib/engineer-session";
import {
  ImportIssueError,
  readGitHubChangeRequest,
} from "../../lib/github-change-request";

export async function signInEngineer(
  _previous: string,
  form: FormData,
): Promise<string> {
  const password = form.get("password");
  if (typeof password !== "string") return "Enter the engineer password.";

  const result = await openEngineerSession(password);
  if (result === "accepted") redirect("/engineer");
  if (result === "limited") return "Wait 15 seconds before trying again.";
  if (result === "unavailable") return "Engineer sign-in is unavailable.";
  return "Incorrect engineer password.";
}

export async function signOutEngineer() {
  await closeEngineerSession();
  redirect("/engineer");
}

export async function importIssue(
  _previous: string,
  form: FormData,
): Promise<string> {
  if (!(await isEngineer()))
    return "Sign in as an engineer to import an issue.";
  const input = form.get("issue");
  const issue =
    typeof input === "string" && /^[1-9]\d*$/.test(input) ? Number(input) : NaN;
  if (!Number.isSafeInteger(issue) || issue > 2147483647)
    return "Enter a GitHub issue number.";

  try {
    const request = await readGitHubChangeRequest(issue);
    const id = await changeRequests.createTask({
      context: request.context,
      analysisSummary: request.summary,
      submittedAt: request.submittedAt,
      analyzedAt: new Date().toISOString(),
    });
    if (typeof id !== "string") return "The task could not be created.";
  } catch (error) {
    if (error instanceof ImportIssueError) return error.message;
    if (
      error instanceof DeliveryDatabaseError &&
      (error.code === "23505" || error.code === "55P03")
    )
      return ACTIVE_CHANGE_REPLY;
    return "The issue could not be imported. Check the workflow database setup.";
  }
  redirect("/engineer");
}

function taskId(form: FormData): string | null {
  const id = form.get("taskId");
  return isTaskId(id) ? id : null;
}

export async function reactivateBlockedTask(
  _previous: string,
  form: FormData,
): Promise<string> {
  if (!(await isEngineer()))
    return "Sign in as an engineer to reactivate a task.";
  const id = taskId(form);
  if (!id) return "Enter the blocked task ID.";
  try {
    if ((await changeRequests.reactivateBlockedTask(id)) !== true) {
      return "No eligible blocked task matches that ID.";
    }
  } catch (error) {
    if (
      error instanceof DeliveryDatabaseError &&
      (error.code === "23505" || error.code === "55P03")
    )
      return ACTIVE_CHANGE_REPLY;
    return "The task could not be reactivated.";
  }
  redirect("/engineer");
}

export async function approveEngineerChange(
  _previous: string,
  form: FormData,
): Promise<string> {
  if (!(await isEngineer()))
    return "Sign in as an engineer to approve a request.";
  const id = taskId(form);
  if (!id) return "This task could not be identified.";

  try {
    if ((await changeRequests.approveEngineerChange(id)) !== true) {
      return "This task is no longer waiting for engineer approval.";
    }
  } catch {
    return "The engineer approval could not be saved.";
  }
  redirect("/engineer");
}

export async function markChangeAiReady(
  _previous: string,
  form: FormData,
): Promise<string> {
  if (!(await isEngineer()))
    return "Sign in as an engineer to mark a request AI Ready.";
  const id = taskId(form);
  const criteria = form.get("criteria");
  const writableFiles = form.get("writableFiles");
  if (!id || typeof criteria !== "string" || typeof writableFiles !== "string")
    return "Enter the approved criteria and files.";

  const scope = parseAgentScope({
    summary: form.get("summary"),
    criteria: splitCriteria(criteria),
    writableFiles: writableFiles
      .split(/\r?\n/)
      .map((file) => file.trim())
      .filter(Boolean),
  });
  if (!scope || !isEligibleAgentScope(scope)) {
    return "Enter a scoped Pocket Courier change, verifiable criteria, and exact game source or asset paths.";
  }

  try {
    if ((await changeRequests.markAiReady(id, scope)) !== true) {
      return "This task is no longer waiting to be marked AI Ready.";
    }
  } catch {
    return "The AI Ready status could not be saved.";
  }
  after(async () => {
    await dispatchDeveloperTask(id);
  });
  redirect("/engineer");
}

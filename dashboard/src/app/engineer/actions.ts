"use server";

import { parseAgentScope } from "@ai-dflow/contracts/change-request";
import { isEligibleAgentScope } from "@ai-dflow/workflow/delivery";
import { splitCriteria } from "@ai-dflow/workflow/intake";
import { redirect } from "next/navigation";
import { deliveryRpc, DeliveryDatabaseError } from "../../lib/delivery-db";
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
    const id = await deliveryRpc("create_delivery_task", {
      p_context: request.context,
      p_analysis_summary: request.summary,
      p_submitted_at: request.submittedAt,
      p_analyzed_at: new Date().toISOString(),
    });
    if (typeof id !== "string") return "The task could not be created.";
  } catch (error) {
    if (error instanceof ImportIssueError) return error.message;
    if (error instanceof DeliveryDatabaseError && error.code === "23505")
      return "Another task is already active.";
    if (error instanceof DeliveryDatabaseError && error.code === "55P03")
      return "A change request is being analyzed. Import this issue when the flow is waiting.";
    return "The issue could not be imported. Check the workflow database setup.";
  }
  redirect("/engineer");
}

function taskId(form: FormData): string | null {
  const id = form.get("taskId");
  return typeof id === "string" &&
    /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)
    ? id
    : null;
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
    if (
      (await deliveryRpc("approve_engineer_change", { p_task_id: id })) !== true
    ) {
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
    if (
      (await deliveryRpc("mark_change_ai_ready", {
        p_task_id: id,
        p_scope: scope,
      })) !== true
    ) {
      return "This task is no longer waiting to be marked AI Ready.";
    }
  } catch {
    return "The AI Ready status could not be saved.";
  }
  redirect("/engineer");
}

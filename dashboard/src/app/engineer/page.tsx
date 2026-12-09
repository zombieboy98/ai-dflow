import {
  parseTrackedChangeRequest,
  readinessLabels,
} from "@ai-dflow/contracts/change-request";
import { ACTIVE_CHANGE_REPLY } from "@ai-dflow/contracts/intake";
import Link from "next/link";
import {
  getActiveChangeRequest,
  hasActiveTask,
} from "../../services/change-request-service";
import { isEngineer } from "../../lib/engineer-session";
import { ExternalLink } from "../external-link";
import { EngineerForm } from "./action-form";
import {
  approveEngineerChange,
  importIssue,
  markChangeAiReady,
  reactivateBlockedTask,
  signInEngineer,
  signOutEngineer,
} from "./actions";

export const metadata = { title: "Engineer | AI Delivery Flow" };

async function activeRequest() {
  try {
    const result = await getActiveChangeRequest();
    if (result === null) {
      const occupied = await hasActiveTask();
      if (typeof occupied === "boolean")
        return { status: occupied ? "occupied" : "empty" } as const;
    }
    const request = parseTrackedChangeRequest(result);
    if (request) return { status: "found", request } as const;
  } catch {
    return { status: "unavailable" } as const;
  }
  return { status: "unavailable" } as const;
}

export default async function EngineerPage() {
  const engineer = await isEngineer();
  const active = engineer ? await activeRequest() : null;

  return (
    <main className="shell">
      <header className="intro">
        <Link href="/">AI Delivery Flow</Link>
        <h1>Engineer</h1>
      </header>
      <section className="panel engineer-panel">
        {!engineer ? (
          <EngineerForm action={signInEngineer} label="Sign in as engineer">
            <label>
              Password
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                required
              />
            </label>
          </EngineerForm>
        ) : (
          <>
            <div className="delivery-flow-header">
              <h2>Change request approval</h2>
              <form action={signOutEngineer}>
                <button className="button" type="submit">
                  Sign out
                </button>
              </form>
            </div>
            {active?.status === "unavailable" ? (
              <p role="status">The workflow database is unavailable.</p>
            ) : active?.status === "occupied" ? (
              <p role="status">{ACTIVE_CHANGE_REPLY}</p>
            ) : active?.status === "empty" ? (
              <>
                <EngineerForm action={importIssue} label="Import GitHub issue">
                  <label>
                    Issue number
                    <input
                      type="number"
                      name="issue"
                      min={1}
                      step={1}
                      required
                    />
                  </label>
                </EngineerForm>
                <EngineerForm
                  action={reactivateBlockedTask}
                  label="Reactivate blocked task"
                >
                  <label>
                    Blocked task ID
                    <input type="text" name="taskId" required />
                  </label>
                </EngineerForm>
              </>
            ) : active?.status === "found" ? (
              <RequestApproval record={active.request} />
            ) : null}
          </>
        )}
      </section>
    </main>
  );
}

function RequestApproval({
  record,
}: Readonly<{
  record: NonNullable<ReturnType<typeof parseTrackedChangeRequest>>;
}>) {
  const { request, status, taskId, scope } = record;
  return (
    <article className="engineer-request">
      <span className="release-label">{readinessLabels[status]}</span>
      <h3>{request.title}</h3>
      <p>
        Task ID <code>{taskId}</code>
      </p>
      {request.version !== 1 ? (
        <p>
          As a {request.story.asA}, I want {request.story.iWant}, so that{" "}
          {request.story.soThat}
        </p>
      ) : (
        <p>{request.proposal}</p>
      )}
      <ul>
        {request.criteria.map((criterion, index) => (
          <li key={index}>{criterion}</li>
        ))}
      </ul>
      {request.issue !== null ? (
        <ExternalLink
          href={`https://github.com/${request.repository}/issues/${request.issue}`}
        >
          GitHub issue #{request.issue}
        </ExternalLink>
      ) : null}
      {status === "needs-engineer-approval" ? (
        <EngineerForm
          action={approveEngineerChange}
          label="Approve engineering request"
        >
          <input type="hidden" name="taskId" value={taskId} />
        </EngineerForm>
      ) : status === "needs-ai-ready" ? (
        <EngineerForm action={markChangeAiReady} label="Mark AI Ready">
          <input type="hidden" name="taskId" value={taskId} />
          <label>
            Approved game scope
            <textarea
              name="summary"
              defaultValue={
                request.kind === "scoped-game-change" ? request.proposal : ""
              }
              rows={2}
              required
            />
          </label>
          <label>
            Acceptance criteria, one per line
            <textarea
              name="criteria"
              defaultValue={
                request.kind === "scoped-game-change"
                  ? request.criteria.join("\n")
                  : ""
              }
              rows={3}
              required
            />
          </label>
          <label>
            Writable game files, one path per line
            <textarea
              name="writableFiles"
              placeholder="game/src/engine.ts"
              rows={3}
              required
            />
          </label>
        </EngineerForm>
      ) : scope ? (
        <>
          <h4>Approved game scope</h4>
          <p>{scope.summary}</p>
          <ul>
            {scope.criteria.map((criterion, index) => (
              <li key={index}>{criterion}</li>
            ))}
          </ul>
          <ul>
            {scope.writableFiles.map((file) => (
              <li key={file}>
                <code>{file}</code>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </article>
  );
}

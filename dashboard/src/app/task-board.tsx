"use client";

import { useEffect, useState } from "react";
import { stages } from "@ai-dflow/workflow/policy";
import { ResetTestDataButton } from "./reset-test-data-button";
import { useTaskDetails } from "./task-details-dialog";
import type { TaskBoardEntry } from "../services/task-board-service";

type TaskBoardSnapshot = Readonly<{
  tasks: readonly TaskBoardEntry[];
  mode: "demo" | "live";
}>;

export function TaskBoard({
  version,
  onRetry,
  canResetTestData,
  onReset,
}: Readonly<{
  version: number;
  onRetry: () => void;
  canResetTestData: boolean;
  onReset: () => void;
}>) {
  const openTask = useTaskDetails();
  const [snapshot, setSnapshot] = useState<TaskBoardSnapshot | null>(null);
  const [failed, setFailed] = useState(false);
  const [resetConfirmed, setResetConfirmed] = useState(false);

  function resetBoard() {
    setSnapshot({ tasks: [], mode: "live" });
    setFailed(false);
    setResetConfirmed(true);
    onReset();
  }

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const timeout = AbortSignal.timeout(12000);
      let status: number | undefined;
      let requestId: string | undefined;
      try {
        const response = await fetch("/api/tasks", {
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, timeout]),
        });
        status = response.status;
        if (!response.ok) {
          const failure = (await response.json().catch(() => null)) as {
            requestId?: unknown;
          } | null;
          if (typeof failure?.requestId === "string")
            requestId = failure.requestId;
          throw new Error("Taskboard request failed");
        }
        const next = (await response.json()) as TaskBoardSnapshot;
        if (
          !next ||
          !Array.isArray(next.tasks) ||
          (next.mode !== "live" && next.mode !== "demo")
        ) {
          throw new Error("Invalid Taskboard response");
        }
        if (controller.signal.aborted) return;
        setSnapshot(next);
        setFailed(false);
      } catch {
        if (controller.signal.aborted) return;
        console.warn("Taskboard could not load tasks", {
          reason: timeout.aborted
            ? "request timed out"
            : status && status >= 400
              ? "server returned an error"
              : status
                ? "unexpected response format"
                : "network request failed",
          status,
          requestId,
        });
        setFailed(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [version]);

  const tasks = snapshot?.tasks ?? [];
  return (
    <section aria-labelledby="board-title" className="panel board-panel">
      <header className="board-header">
        <div className="board-heading">
          <h2 id="board-title">Taskboard</h2>
          {canResetTestData ? (
            <ResetTestDataButton onReset={resetBoard} />
          ) : null}
        </div>
        {snapshot?.mode === "demo" ? (
          <p>Sample timeline. Play the game to try the current local build.</p>
        ) : null}
        {!snapshot && !failed ? <p role="status">Loading tasks…</p> : null}
        {failed ? (
          <>
            <p role="status">
              {snapshot
                ? "Could not refresh tasks."
                : "The taskboard is temporarily unavailable."}
            </p>
            <button type="button" className="button" onClick={onRetry}>
              Retry loading tasks
            </button>
          </>
        ) : null}
        {snapshot?.mode === "live" && !failed && tasks.length === 0 ? (
          <p role="status">
            {resetConfirmed ? "Test data cleared." : "No approved tasks yet."}
          </p>
        ) : null}
      </header>
      <ol className="stages">
        {stages.map((stage) => (
          <li key={stage} className="stage" data-stage={stage}>
            <span className="stage-name">{stage}</span>
            {tasks
              .filter((task) => task.stage === stage)
              .map((task) => (
                <button
                  className="task"
                  key={task.id}
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => openTask(task.id)}
                >
                  <span>{task.title}</span>
                  {stage === "Blocked" ? <small>{task.readiness}</small> : null}
                </button>
              ))}
          </li>
        ))}
      </ol>
    </section>
  );
}

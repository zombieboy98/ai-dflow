"use client";

import { useEffect, useState } from "react";
import { stages } from "@ai-dflow/workflow/policy";
import { useTaskDetails } from "./task-details-dialog";
import type { TaskBoardEntry } from "../services/task-board-service";

type TaskBoardSnapshot = Readonly<{
  tasks: readonly TaskBoardEntry[];
  mode: "demo" | "live";
}>;

export function TaskBoard({
  version,
  onRetry,
}: Readonly<{ version: number; onRetry: () => void }>) {
  const openTask = useTaskDetails();
  const [snapshot, setSnapshot] = useState<TaskBoardSnapshot | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/tasks", {
          cache: "no-store",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(6500),
          ]),
        });
        if (!response.ok) throw new Error("Taskboard request failed");
        const next = (await response.json()) as TaskBoardSnapshot;
        if (controller.signal.aborted) return;
        setSnapshot(next);
        setFailed(false);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [version]);

  const tasks = snapshot?.tasks ?? [];
  return (
    <section aria-labelledby="board-title" className="panel board-panel">
      <header className="board-header">
        <h2 id="board-title">Taskboard</h2>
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
          <p>No approved tasks yet.</p>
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

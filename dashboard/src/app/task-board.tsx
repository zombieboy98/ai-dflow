"use client";

import { stages } from "@ai-dflow/workflow/policy";
import { useTaskDetails } from "./task-details-dialog";
import type { TaskBoardEntry } from "../services/task-board-service";

export function TaskBoard({
  tasks,
  mode,
}: Readonly<{
  tasks: readonly TaskBoardEntry[];
  mode: "demo" | "live" | "loading" | "unavailable";
}>) {
  const openTask = useTaskDetails();

  return (
    <section aria-labelledby="board-title" className="panel board-panel">
      <header className="board-header">
        <h2 id="board-title">Taskboard</h2>
        {mode === "demo" ? (
          <p>Sample timeline. Play the game to try the current local build.</p>
        ) : null}
        {mode === "loading" ? <p role="status">Loading tasks…</p> : null}
        {mode === "unavailable" ? (
          <p role="status">The taskboard is temporarily unavailable.</p>
        ) : null}
        {mode === "live" && tasks.length === 0 ? (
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

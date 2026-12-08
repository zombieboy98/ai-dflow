"use client";

import { stages } from "@ai-dflow/workflow/policy";
import { useRef, useState } from "react";
import type { TaskBoardEntry } from "../services/task-board-service";

export function TaskBoard({
  tasks,
  mode,
}: Readonly<{
  tasks: readonly TaskBoardEntry[];
  mode: "demo" | "live" | "loading" | "unavailable";
}>) {
  const [selectedId, setSelectedId] = useState<TaskBoardEntry["id"] | null>(
    null,
  );
  const dialog = useRef<HTMLDialogElement>(null);
  const selected = tasks.find((task) => task.id === selectedId);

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
                  onClick={() => {
                    setSelectedId(task.id);
                    dialog.current?.showModal();
                  }}
                >
                  <span>{task.title}</span>
                  {stage === "Blocked" ? <small>{task.readiness}</small> : null}
                </button>
              ))}
          </li>
        ))}
      </ol>
      <dialog
        aria-labelledby="task-title"
        ref={dialog}
        onClose={() => setSelectedId(null)}
      >
        <div className="dialog-header">
          <h2 id="task-title">{selected?.title}</h2>
          <form method="dialog">
            <button className="button close" type="submit">
              Close
            </button>
          </form>
        </div>
        {selected ? (
          <>
            <p className="dialog-status">
              {selected.stage} · {selected.readiness}
              {mode === "demo" ? " · Sample task" : ""}
            </p>
            {selected.issueUrl ? (
              <p>
                <a href={selected.issueUrl}>GitHub issue</a>
              </p>
            ) : null}
            {selected.pullRequestUrl ? (
              <p>
                <a href={selected.pullRequestUrl}>Pull request</a>
              </p>
            ) : null}
            <h3>Acceptance criteria</h3>
            <ul className="criteria">
              {selected.criteria.map((criterion, index) => (
                <li key={index}>{criterion}</li>
              ))}
            </ul>
            <h3>History</h3>
            <ol className="history">
              {selected.history.map(({ title, detail }, index) => (
                <li key={index}>
                  <strong>{title}</strong>
                  <p>{detail}</p>
                </li>
              ))}
            </ol>
          </>
        ) : null}
      </dialog>
    </section>
  );
}

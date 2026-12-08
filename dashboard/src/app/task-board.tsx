"use client";

import { stages } from "@ai-dflow/workflow/policy";
import { useRef, useState } from "react";
import { demoTasks, type DemoTask } from "./demo-data";

export function TaskBoard() {
  const [selected, setSelected] = useState<DemoTask | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  function openTask(task: DemoTask) {
    setSelected(task);
    dialog.current?.showModal();
  }

  return (
    <section aria-labelledby="board-title" className="panel board-panel">
      <header className="board-header">
        <h2 id="board-title">Taskboard</h2>
        <p>Sample timeline. Play the game to try the current local build.</p>
      </header>
      <ol className="stages">
        {stages.map((stage) => (
          <li key={stage} className="stage" data-stage={stage}>
            <span className="stage-name">{stage}</span>
            {demoTasks
              .filter((task) => task.stage === stage)
              .map((task) => (
                <button
                  className="task"
                  key={task.id}
                  type="button"
                  onClick={() => openTask(task)}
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
        onClose={() => setSelected(null)}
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
              {selected.stage} · {selected.readiness} · Sample task
            </p>
            <h3>Acceptance criteria</h3>
            <ul className="criteria">
              {selected.criteria.map((criterion) => (
                <li key={criterion}>{criterion}</li>
              ))}
            </ul>
            <h3>History</h3>
            <ol className="history">
              {selected.history.map(({ title, detail }) => (
                <li key={title}>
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

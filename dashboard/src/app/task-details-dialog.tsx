"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { TaskDetails } from "../services/task-board-service";
import type { TaskHistoryEvent } from "../lib/task-history";
import { ActorBadge, ActorIcon } from "./actor-badge";
import { ExternalLink } from "./external-link";

type TaskId = TaskDetails["id"];
type OpenTask = (id: TaskId) => void;

const TaskDetailsContext = createContext<OpenTask | null>(null);
const timestamp = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
  timeZoneName: "short",
});

export function useTaskDetails() {
  const openTask = useContext(TaskDetailsContext);
  if (!openTask) throw new Error("Task details require a dialog provider");
  return openTask;
}

function duration(startedAt: string, endedAt: string | number) {
  const seconds = Math.max(
    0,
    Math.floor((new Date(endedAt).getTime() - Date.parse(startedAt)) / 1000),
  );
  if (seconds === 0) return "<1s";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return [
    hours ? `${hours}h` : "",
    minutes ? `${minutes}m` : "",
    `${seconds % 60}s`,
  ]
    .filter(Boolean)
    .join(" ");
}

function TaskTimeline({
  events,
  now,
}: Readonly<{ events: readonly TaskHistoryEvent[]; now: number }>) {
  if (events.length === 0)
    return <p className="task-history-empty">No events recorded yet.</p>;

  return (
    <ol className="history" aria-label="Task events, newest first">
      {events.map((event) => {
        const end = event.endedAt ?? (event.ongoing ? now : null);
        return (
          <li
            key={event.id}
            className="history-event"
            data-completed={event.completed || undefined}
          >
            {event.completed ? (
              <span
                className="history-event-marker"
                role="img"
                aria-label="Completed"
              >
                <ActorIcon kind="done" />
              </span>
            ) : null}
            <div className="history-event-header">
              <strong>{event.title}</strong>
              <ActorBadge actor={event.actor} />
            </div>
            <p>{event.detail}</p>
            {event.evidence ? (
              <ExternalLink
                className="history-evidence"
                href={event.evidence.url}
              >
                {event.evidence.label}
              </ExternalLink>
            ) : null}
            <div className="history-event-time">
              <time dateTime={event.startedAt}>
                {end !== null || event.ongoing === false
                  ? "Started "
                  : "Recorded "}
                {timestamp.format(new Date(event.startedAt))}
              </time>
              <span>
                {end !== null
                  ? `Duration ${duration(event.startedAt, end)}${event.ongoing ? " so far" : ""}`
                  : event.ongoing === false
                    ? "Duration unavailable"
                    : "Milestone"}
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function TaskDetailsProvider({
  children,
}: Readonly<{ children: ReactNode }>) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [id, setId] = useState<TaskId | null>(null);
  const [task, setTask] = useState<TaskDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const openTask = useCallback((taskId: TaskId) => {
    setId(taskId);
    setTask(null);
    setError(null);
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    if (id === null) return;
    const lifetime = new AbortController();
    let timer: number | undefined;
    async function refresh(taskId: TaskId) {
      try {
        const response = await fetch(
          `/api/tasks/${encodeURIComponent(taskId)}`,
          {
            cache: "no-store",
            signal: AbortSignal.any([
              lifetime.signal,
              AbortSignal.timeout(5000),
            ]),
          },
        );
        if (!response.ok)
          throw new Error(
            response.status === 404
              ? "This task is no longer available."
              : "Task details are temporarily unavailable.",
          );
        const details = (await response.json()) as TaskDetails;
        if (lifetime.signal.aborted) return;
        setNow(Date.now());
        setTask(details);
        setError(null);
        if (
          typeof taskId === "string" &&
          details.stage !== "Released" &&
          details.stage !== "Blocked"
        ) {
          timer = window.setTimeout(() => void refresh(taskId), 5000);
        }
      } catch (cause) {
        if (lifetime.signal.aborted) return;
        setError(
          cause instanceof Error && cause.name === "Error"
            ? cause.message
            : "Task details are temporarily unavailable.",
        );
      }
    }
    void refresh(id);
    return () => {
      lifetime.abort();
      window.clearTimeout(timer);
    };
  }, [id]);

  return (
    <TaskDetailsContext.Provider value={openTask}>
      {children}
      <dialog
        className="task-details-dialog"
        aria-labelledby="task-title"
        ref={dialog}
        onClose={() => setId(null)}
      >
        <div className="dialog-header">
          <h2 id="task-title">{task?.title ?? "Task details"}</h2>
          <form method="dialog">
            <button className="button close" type="submit">
              Close
            </button>
          </form>
        </div>
        {error ? <p role="status">{error}</p> : null}
        {!task && !error ? <p role="status">Loading task…</p> : null}
        {task ? (
          <>
            <p className="dialog-status">
              {task.stage === "Review" ? "Code review" : task.stage} ·{" "}
              {task.readiness}
              {typeof task.id === "number" ? " · Sample task" : ""}
            </p>
            {task.issueUrl ? (
              <p>
                <ExternalLink href={task.issueUrl}>GitHub issue</ExternalLink>
              </p>
            ) : null}
            {task.pullRequestUrl ? (
              <p>
                <ExternalLink href={task.pullRequestUrl}>
                  Pull request
                </ExternalLink>
              </p>
            ) : null}
            <h3>Acceptance criteria</h3>
            <ul className="criteria">
              {task.criteria.map((criterion, index) => (
                <li key={index}>{criterion}</li>
              ))}
            </ul>
            <h3>History</h3>
            <TaskTimeline events={task.history} now={now} />
          </>
        ) : null}
      </dialog>
    </TaskDetailsContext.Provider>
  );
}

import { useEffect, useState } from "react";
import {
  deliverySteps,
  type DeliveryStep,
  type DeliveryTimings,
  type projectDeliveryFlow,
} from "../lib/delivery-progress";
import { formatDeliveryDuration } from "../lib/delivery-timing";
import { ActorBadge, ActorIcon } from "./actor-badge";
import { useTaskDetails } from "./task-details-dialog";

export function DeliverySteps({
  progress,
  taskId,
  actions,
  timings,
}: Readonly<{
  progress: ReturnType<typeof projectDeliveryFlow>;
  taskId: string | undefined;
  timings: DeliveryTimings | undefined;
  actions: Readonly<
    Partial<
      Record<
        DeliveryStep,
        {
          label: string;
          busy: boolean;
          disabled?: boolean;
          onClick: () => void;
        }
      >
    >
  >;
}>) {
  const openTask = useTaskDetails();
  const [now, setNow] = useState<number | null>(null);
  const isTiming = deliverySteps.some(([id]) => timings?.[id]?.end === null);
  useEffect(() => {
    if (!isTiming) return;
    const tick = () => setNow(Date.now());
    const start = window.setTimeout(tick, 0);
    const interval = window.setInterval(tick, 1000);
    return () => {
      window.clearTimeout(start);
      window.clearInterval(interval);
    };
  }, [isTiming]);
  return (
    <ol aria-label="Software delivery steps">
      {deliverySteps.map(([id, label, actor]) => {
        const step = progress[id];
        const action = actions[id];
        const timing = timings?.[id];
        const duration = timing
          ? formatDeliveryDuration(timing, now ?? Date.parse(timing.start))
          : null;
        const active =
          step.state === "pending" ||
          step.state === "current" ||
          step.state === "attention";
        const content = (
          <>
            <div className="flow-icons">
              <ActorBadge actor={actor} iconOnly />
              {step.state === "complete" && <ActorIcon kind="done" />}
            </div>
            <span className="flow-step-label">{label}</span>
            <small>{step.detail}</small>
          </>
        );
        return (
          <li
            key={id}
            data-step={id}
            data-state={step.state}
            aria-current={active ? "step" : undefined}
          >
            {(active || (id === "review" && step.state === "complete")) &&
            taskId ? (
              <button
                className="flow-step-button"
                type="button"
                aria-haspopup="dialog"
                onClick={() => openTask(taskId)}
              >
                {content}
              </button>
            ) : (
              <div className="flow-step-content">{content}</div>
            )}
            {action ? (
              <button
                type="button"
                className="button flow-retry"
                disabled={action.busy || action.disabled}
                onClick={action.onClick}
              >
                {action.busy ? "Queuing…" : action.label}
              </button>
            ) : null}
            {duration && (
              <time className="flow-duration" dateTime={duration.dateTime}>
                {duration.label}
              </time>
            )}
          </li>
        );
      })}
    </ol>
  );
}

import {
  deliverySteps,
  type projectDeliveryFlow,
} from "../lib/delivery-progress";
import { ActorBadge, ActorIcon } from "./actor-badge";
import { useTaskDetails } from "./task-details-dialog";

export function DeliverySteps({
  progress,
  taskId,
  retryReview,
  retrying,
}: Readonly<{
  progress: ReturnType<typeof projectDeliveryFlow>;
  taskId: string | undefined;
  retryReview: (() => void) | undefined;
  retrying: boolean;
}>) {
  const openTask = useTaskDetails();
  return (
    <ol aria-label="Software delivery steps">
      {deliverySteps.map(([label, actor]) => {
        const step = progress[label];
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
            key={label}
            data-state={step.state}
            aria-current={active ? "step" : undefined}
          >
            {(active ||
              (label === "Code review" && step.state === "complete")) &&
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
            {label === "Code review" && retryReview ? (
              <button
                type="button"
                className="button flow-retry"
                disabled={retrying}
                onClick={retryReview}
              >
                {retrying ? "Queuing…" : "Retry code review"}
              </button>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

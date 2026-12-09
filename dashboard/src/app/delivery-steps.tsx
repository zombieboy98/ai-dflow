import {
  deliverySteps,
  type DeliveryStep,
  type projectDeliveryFlow,
} from "../lib/delivery-progress";
import { ActorBadge, ActorIcon } from "./actor-badge";
import { useTaskDetails } from "./task-details-dialog";

export function DeliverySteps({
  progress,
  taskId,
  actions,
}: Readonly<{
  progress: ReturnType<typeof projectDeliveryFlow>;
  taskId: string | undefined;
  actions: Readonly<
    Partial<
      Record<
        DeliveryStep,
        { label: string; busy: boolean; onClick: () => void }
      >
    >
  >;
}>) {
  const openTask = useTaskDetails();
  return (
    <ol aria-label="Software delivery steps">
      {deliverySteps.map(([label, actor]) => {
        const step = progress[label];
        const action = actions[label];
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
            {action ? (
              <button
                type="button"
                className="button flow-retry"
                disabled={action.busy}
                onClick={action.onClick}
              >
                {action.busy ? "Queuing…" : action.label}
              </button>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

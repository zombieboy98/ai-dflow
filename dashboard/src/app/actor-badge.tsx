import { deliveryActors, type DeliveryActor } from "../lib/delivery-actors";

const icons = {
  user: (
    <>
      <circle cx="8" cy="5" r="2.5" />
      <path d="M3 14v-1.25A3.75 3.75 0 0 1 6.75 9h2.5A3.75 3.75 0 0 1 13 12.75V14" />
    </>
  ),
  robot: (
    <>
      <rect x="3" y="5" width="10" height="8" rx="2" />
      <path d="M8 2v3M1 8v2m14-2v2M6 8.5v.5m4-.5v.5" />
    </>
  ),
  console: (
    <>
      <rect x="1.5" y="2.5" width="13" height="11" rx="2" />
      <path d="m4.5 6 2 2-2 2m3.5 0h3.5" />
    </>
  ),
  done: (
    <>
      <circle cx="8" cy="8" r="6.25" />
      <path d="m5.25 8 1.75 1.75 3.75-3.75" />
    </>
  ),
};

export function ActorIcon({ kind }: Readonly<{ kind: keyof typeof icons }>) {
  return (
    <svg
      aria-hidden="true"
      className={kind === "done" ? "flow-check" : undefined}
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {icons[kind]}
    </svg>
  );
}

export function ActorBadge({
  actor,
  iconOnly = false,
}: Readonly<{ actor: DeliveryActor; iconOnly?: boolean }>) {
  const { label, icon } = deliveryActors[actor];
  return (
    <span
      className="actor-badge"
      data-actor={actor}
      aria-label={iconOnly ? label : undefined}
      role={iconOnly ? "img" : undefined}
    >
      <ActorIcon kind={icon} />
      {iconOnly ? null : label}
    </span>
  );
}

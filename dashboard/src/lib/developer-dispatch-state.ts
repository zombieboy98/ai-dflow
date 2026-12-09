export const developerDispatchEvents = [
  "developer-dispatch-queued",
  "developer-dispatched",
  "developer-dispatch-failed",
  "development-started",
  "development-failed",
  "delivery-recovery-queued",
] as const;

export type DeveloperDispatchEvent = (typeof developerDispatchEvents)[number];

export function canResumeDeveloper(
  kind: DeveloperDispatchEvent | null,
  elapsedSeconds: number,
) {
  return (
    elapsedSeconds >= 60 &&
    (kind === null ||
      kind === "developer-dispatch-failed" ||
      kind === "developer-dispatch-queued" ||
      kind === "delivery-recovery-queued" ||
      kind === "development-failed")
  );
}

export function developerDispatchStatus(kind: DeveloperDispatchEvent | null) {
  switch (kind) {
    case "developer-dispatch-queued":
    case "developer-dispatched":
      return "queued";
    case "developer-dispatch-failed":
      return "failed";
    case "development-failed":
      return "run-failed";
    default:
      return null;
  }
}

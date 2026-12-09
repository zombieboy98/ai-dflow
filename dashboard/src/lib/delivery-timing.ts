import {
  deliverySteps,
  type DeliveryProgress,
  type DeliveryStep,
  type DeliveryTiming,
} from "./delivery-progress.ts";

export const timedDeliveryEvents = [
  "request-submitted",
  "analysis-passed",
  "requester-approved",
  "task-created",
  "delivery-recovery-queued",
  "development-started",
  "development-failed",
  "draft-pr-opened",
  "review-fixes-pushed",
  "code-review-started",
  "code-review-approved",
  "code-review-changes-requested",
  "code-review-failed",
  "qa-smoke-started",
  "qa-smoke-passed",
  "qa-smoke-failed",
  "qa-acceptance-passed",
  "qa-acceptance-failed",
  "pr-merged",
  "merge-failed",
  "build-passed",
  "build-failed",
  "task-released",
  "release-failed",
] as const;

type TimingKind = (typeof timedDeliveryEvents)[number];
export type TimedDeliveryEvent = Readonly<{
  kind: TimingKind;
  at: string;
  head: string | null;
}>;

export function deliveryTimings(
  oldestFirst: readonly TimedDeliveryEvent[],
  head: string | null,
  {
    stage,
    codeReview,
    qa: qaStatus,
  }: Pick<DeliveryProgress, "stage" | "codeReview" | "qa">,
) {
  const events = [...oldestFirst].reverse();
  const commitEvents = head
    ? events.filter((event) => event.head === head)
    : [];
  const latest = (kinds: readonly TimingKind[], candidates = events) =>
    candidates.find((event) => kinds.includes(event.kind));
  const since = (
    from: TimedDeliveryEvent | undefined,
    to: TimedDeliveryEvent | undefined,
    running = false,
  ) => {
    if (!from) return undefined;
    if (to && Date.parse(to.at) >= Date.parse(from.at))
      return { start: from.at, end: to.at };
    return running ? { start: from.at, end: null } : undefined;
  };

  const request = latest(["request-submitted"]);
  const analyzed = latest(["analysis-passed"]);
  const approved = latest(["requester-approved"]);
  const created = latest(["task-created"]);
  const pull = latest(["draft-pr-opened", "review-fixes-pushed"], commitEvents);
  const recovery = latest(["delivery-recovery-queued"]);
  const started = latest(["development-started"]);
  const developerStart =
    started && (!recovery || Date.parse(started.at) >= Date.parse(recovery.at))
      ? started
      : undefined;
  const reviewed = latest(
    [
      "code-review-approved",
      "code-review-changes-requested",
      "code-review-failed",
    ],
    commitEvents,
  );
  const qa = latest(
    [
      "qa-smoke-passed",
      "qa-smoke-failed",
      "qa-acceptance-passed",
      "qa-acceptance-failed",
    ],
    commitEvents,
  );
  const acceptance = latest(["qa-acceptance-passed"], commitEvents);
  const merged = latest(["pr-merged"], commitEvents);
  const built = latest(["build-passed"], commitEvents);
  const timings: Record<DeliveryStep, DeliveryTiming | undefined> = {
    request: since(request, request),
    analysis: since(request, analyzed),
    approval: since(analyzed, approved),
    creation: since(approved, created),
    developer: since(
      developerStart,
      latest(["development-failed", "draft-pr-opened", "review-fixes-pushed"]),
      stage === "Doing",
    ),
    "pull-request": since(pull, pull),
    review: since(
      latest(["code-review-started"], commitEvents),
      reviewed,
      codeReview?.status === "running",
    ),
    test: since(
      latest(["qa-smoke-started"], commitEvents),
      qa,
      qaStatus === "running",
    ),
    merge: since(
      acceptance,
      merged ?? latest(["merge-failed"], commitEvents),
      stage === "Testing",
    ),
    build: since(
      merged,
      latest(["build-passed", "build-failed"], commitEvents),
      stage === "Deploying",
    ),
    release: since(
      built,
      latest(["task-released"]) ?? latest(["release-failed"], commitEvents),
      stage === "Deploying",
    ),
  };
  const recorded: Partial<Record<DeliveryStep, DeliveryTiming>> = {};
  for (const [step] of deliverySteps) {
    const timing = timings[step];
    if (timing) recorded[step] = timing;
  }
  return recorded;
}

export function formatDeliveryDuration(timing: DeliveryTiming, now: number) {
  const seconds = Math.max(
    0,
    Math.floor(
      ((timing.end === null ? now : Date.parse(timing.end)) -
        Date.parse(timing.start)) /
        1000,
    ),
  );
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const label = hours
    ? `${hours}h${minutes % 60}m${seconds % 60}s`
    : minutes
      ? `${minutes}m${seconds % 60}s`
      : `${seconds}s`;
  return { label, dateTime: `PT${seconds}S` };
}

import type { RequestReadiness } from "@ai-dflow/contracts/change-request";
import type { Stage } from "@ai-dflow/workflow/policy";

export type CodeReviewProgress = Readonly<{
  head: string;
  status:
    | "waiting"
    | "queued"
    | "running"
    | "failed"
    | "approved"
    | "changes-requested";
  canRetry: boolean;
}>;

export type DeliveryProgress = Readonly<{
  taskId: string;
  stage: Stage;
  readiness: RequestReadiness | null;
  hasPullRequest: boolean;
  canResumeDeveloper?: boolean;
  codeReview?: CodeReviewProgress | null;
  qaResume?: Readonly<{ head: string; status: "ready" | "queued" }> | null;
  qa?: "running" | "smoke-passed" | "acceptance-passed" | "failed" | null;
  releaseStatus?:
    | "merge-waiting-approval"
    | "merge-failed"
    | "build-failed"
    | "release-failed"
    | null;
  timings?: DeliveryTimings;
  hasBuild: boolean;
  dispatch: "queued" | "failed" | "run-failed" | null;
}>;

type StepState = "idle" | "pending" | "current" | "complete" | "attention";
type Step = Readonly<{ detail: string; state: StepState }>;

const idle: Step = { detail: "Idle", state: "idle" };
const pending = (detail = "Pending"): Step => ({ detail, state: "pending" });
const current = (detail: string): Step => ({ detail, state: "current" });
const complete = (detail: string): Step => ({ detail, state: "complete" });
const attention = (detail: string): Step => ({ detail, state: "attention" });

export const deliverySteps = [
  ["request", "Change Request", "visitor"],
  ["analysis", "Analysis", "analyst"],
  ["approval", "User Approval", "visitor"],
  ["creation", "Task Creation", "system"],
  ["developer", "Build", "developer"],
  ["pull-request", "Pull Request", "developer"],
  ["review", "Code Review", "reviewer"],
  ["test", "Test", "tester"],
  ["merge", "Merge", "automation"],
  ["build", "Build", "system"],
  ["release", "Release", "system"],
] as const;

export type DeliveryStep = (typeof deliverySteps)[number][0];
export type DeliveryTiming = Readonly<{ start: string; end: string | null }>;
export type DeliveryTimings = Readonly<
  Partial<Record<DeliveryStep, DeliveryTiming>>
>;

function pickupStep(dispatch: DeliveryProgress["dispatch"] | undefined): Step {
  if (dispatch === "failed") return attention("Dispatch failed");
  if (dispatch === "run-failed") return attention("Run failed");
  return pending(dispatch === "queued" ? "Pending · Queued" : "Pending");
}

function codeReviewStep(progress: CodeReviewProgress | null | undefined): Step {
  switch (progress?.status) {
    case "queued":
      return pending("Pending · Queued");
    case "running":
      return current("In progress");
    case "failed":
      return attention("Retry needed");
    case "approved":
      return complete("Passed");
    case "changes-requested":
      return attention("Changes requested");
    default:
      return pending();
  }
}

export function projectDeliveryFlow(
  input: Readonly<{
    progress: DeliveryProgress | null;
    fallback: "waiting" | "engineer" | "ready";
    saving: boolean;
    analyzing: boolean;
    conversation: boolean;
    draft: boolean;
    analysis: "Accepted" | "Engineer review" | "Rejected" | null;
    approval: "waiting" | "approved" | "rejected" | null;
  }>,
) {
  const {
    progress,
    fallback,
    saving,
    analyzing,
    conversation,
    draft,
    analysis,
    approval,
  } = input;
  const saved = progress !== null || fallback !== "waiting";
  const stage = progress?.stage;
  const ready = progress
    ? progress.readiness === "ai-ready"
    : fallback === "ready";
  const hasPullRequest = progress?.hasPullRequest === true;
  const testing = stage === "Testing";
  const deploying = stage === "Deploying";
  const released = stage === "Released";
  const pastReview = testing || deploying || released;
  const approved = progress?.codeReview?.status === "approved";
  const acceptancePassed = testing && progress?.qa === "acceptance-passed";
  const releaseStatus = progress?.releaseStatus;
  const steps: Record<DeliveryStep, Step> = {
    request:
      saved || analyzing || conversation || analysis
        ? complete("Received")
        : idle,
    analysis: saved
      ? complete("Accepted")
      : analyzing
        ? current("In progress")
        : analysis === "Rejected"
          ? attention(analysis)
          : analysis
            ? complete(analysis)
            : conversation
              ? current("Needs details")
              : idle,
    approval:
      saved || approval === "approved"
        ? complete("Approved")
        : approval === "rejected"
          ? attention("Rejected")
          : draft
            ? current("Waiting")
            : idle,
    creation: saved
      ? complete("Saved")
      : saving
        ? current("In progress")
        : idle,
    developer:
      saved && !ready
        ? current("Engineer approval")
        : stage === "Doing"
          ? current(hasPullRequest ? "Applying review fixes" : "In progress")
          : hasPullRequest || pastReview
            ? complete("Completed")
            : saved
              ? pickupStep(progress?.dispatch)
              : idle,
    "pull-request": hasPullRequest ? complete("Opened") : idle,
    review: pastReview
      ? complete("Completed")
      : stage === "Review"
        ? codeReviewStep(progress?.codeReview)
        : idle,
    test:
      deploying || released || acceptancePassed
        ? complete("Passed")
        : progress?.qa === "smoke-passed"
          ? attention("Coverage missing")
          : progress?.qa === "failed" && (testing || approved)
            ? attention("Retry needed")
            : testing
              ? current("In progress")
              : approved
                ? pending()
                : idle,
    merge:
      deploying || released
        ? complete("Merged")
        : acceptancePassed && releaseStatus === "merge-failed"
          ? attention("Retry needed")
          : acceptancePassed && releaseStatus === "merge-waiting-approval"
            ? pending("Waiting for QA approval")
            : acceptancePassed
              ? pending()
              : idle,
    build:
      released || progress?.hasBuild
        ? complete("Built")
        : deploying && releaseStatus === "build-failed"
          ? attention("Retry needed")
          : deploying
            ? current("In progress")
            : idle,
    release: released
      ? complete("Released")
      : deploying && releaseStatus === "release-failed"
        ? attention("Retry needed")
        : deploying && progress?.hasBuild
          ? current("In progress")
          : idle,
  };
  return steps;
}

const developerStatus: Readonly<Record<string, string>> = {
  "Run failed": "The Developer run failed and is waiting for a retry",
  "Dispatch failed": "The Developer workflow could not start automatically",
  "Engineer approval": "Waiting for engineer approval",
  "In progress": "Developer Agent is processing the task",
  "Applying review fixes": "Developer Agent is applying review fixes",
  "Pending · Queued": "Developer Agent is queued",
  Pending: "Waiting for the Developer Agent",
};

export function deliveryStatus({
  progress,
  developer,
  availability,
  analyzing,
  saving,
  hasDraft,
  hasConversation,
}: Readonly<{
  progress: DeliveryProgress | null;
  developer: string;
  availability: "active" | "checking" | "open" | "unavailable";
  analyzing: boolean;
  saving: boolean;
  hasDraft: boolean;
  hasConversation: boolean;
}>) {
  if (saving) return "Saving your approved task";
  if (analyzing) return "Analyzing a change request";

  switch (progress?.stage) {
    case "Released":
      return "Change released. Waiting for a change request";
    case "Review":
      switch (progress.codeReview?.status) {
        case "running":
          return "Code review is in progress";
        case "queued":
          return "Code review is queued";
        case "failed":
          return "Code review is waiting for a retry";
        case "approved":
          return progress.qa === "failed"
            ? "QA browser checks need attention"
            : "Code review passed. Waiting for QA";
        case "changes-requested":
          return "Code review requested changes";
        default:
          return "Pull request ready for code review";
      }
    case "Testing":
      if (progress.qa === "acceptance-passed") {
        if (progress.releaseStatus === "merge-failed")
          return "Merge is waiting for a retry";
        if (progress.releaseStatus === "merge-waiting-approval")
          return "Waiting for QA to approve the pull request";
        return "Acceptance criteria passed. Waiting for merge";
      }
      if (progress.qa === "smoke-passed")
        return "Smoke tests passed. Some acceptance criteria need browser coverage.";
      return progress.qa === "failed"
        ? "QA browser checks need attention"
        : "QA is in progress";
    case "Deploying":
      if (progress.releaseStatus === "build-failed")
        return "Build verification failed";
      if (progress.releaseStatus === "release-failed")
        return "Production release is waiting for a retry";
      return progress.hasBuild
        ? "Release is in progress"
        : "Build is in progress";
  }

  const developerMessage = developerStatus[developer];
  if (developerMessage) return developerMessage;
  if (availability === "active") return "A change is in progress";
  if (availability === "checking") return "Checking for an active change";
  if (availability === "unavailable")
    return "Change request intake is unavailable";
  if (hasDraft) return "Waiting for your approval";
  if (hasConversation) return "Waiting for more details";
  return "Waiting for a change request";
}

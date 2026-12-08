export const stages = [
  "Triage",
  "Todo",
  "Doing",
  "Review",
  "Testing",
  "Deploying",
  "Released",
  "Blocked",
] as const;

export type Stage = (typeof stages)[number];

export const changeKinds = [
  "scoped-game-change",
  "new-dependency",
  "major-refactor",
  "architecture-change",
  "save-format-change",
] as const;

export type ChangeKind = (typeof changeKinds)[number];

export type StartDecision =
  "Needs Triage" | "Needs Engineer Approval" | "Needs AI Ready" | "AI Ready";

export function decideAgentStart(
  approvedKind: ChangeKind | null,
  aiReady: boolean,
  engineerApproved: boolean,
): StartDecision {
  if (approvedKind === null) {
    return "Needs Triage";
  }

  if (approvedKind !== "scoped-game-change" && !engineerApproved) {
    return "Needs Engineer Approval";
  }

  return aiReady ? "AI Ready" : "Needs AI Ready";
}

export type ChangedPath = Readonly<{
  path: string;
  oldMode: string;
  newMode: string;
}>;

const writableDirectories = /^game\/(?:src|assets)\//;
const regularModes = new Set(["000000", "100644", "100755"]);
const protectedSegments =
  /(?:^|\/)(?:\.[^/]+|node_modules|package\.json|[^/]*lock\.(?:json|yaml|yml)|(?:pnpm-workspace|tsconfig(?:\.[^/]+)?|(?:vite|eslint|vercel)\.config)\.[^/]+)(?:\/|$)/i;

export function isAgentWritablePath(path: string): boolean {
  return (
    writableDirectories.test(path) &&
    !protectedSegments.test(path) &&
    !path.includes("\\") &&
    !path.includes("\0") &&
    path
      .split("/")
      .every((segment) => segment && segment !== "." && segment !== "..")
  );
}

export function rejectedAgentPaths(changes: readonly ChangedPath[]): string[] {
  return changes
    .filter(
      ({ path, oldMode, newMode }) =>
        !isAgentWritablePath(path) ||
        !regularModes.has(oldMode) ||
        !regularModes.has(newMode),
    )
    .map(({ path }) => path);
}

export function requiresEngineerReview(paths: readonly string[]): boolean {
  return paths.some(
    (path) =>
      path !== "README.md" &&
      !path.startsWith("docs/") &&
      !isAgentWritablePath(path),
  );
}

type Review = Readonly<{
  reviewer: string;
  commit: string;
  state: string;
}>;

export function hasEngineerApproval(
  reviews: readonly Review[],
  engineers: ReadonlySet<string>,
  author: string,
  head: string,
): boolean {
  const latestReviews = new Map<string, Review>();

  for (const review of reviews) {
    const reviewer = review.reviewer.toLowerCase();
    if (
      engineers.has(reviewer) &&
      reviewer !== author.toLowerCase() &&
      ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(review.state)
    ) {
      latestReviews.set(reviewer, review);
    }
  }

  return [...latestReviews.values()].some(
    ({ state, commit }) => state === "APPROVED" && commit === head,
  );
}

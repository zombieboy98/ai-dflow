import type { ChangeRequestContext } from "./change-request.ts";

export type AgentRole = "developer" | "reviewer" | "qa";

export type AgentTask = ChangeRequestContext;

export type QaEvidence =
  | Readonly<{ head: string; outcome: "passed"; report: string }>
  | Readonly<{
      head: string;
      outcome: "reproduced" | "infrastructure-error";
      report: string;
      reproduction: string;
    }>;

export type FileEdit = Readonly<{ path: string; content: string | null }>;

export const reviewFindingCategories = [
  "correctness",
  "security",
  "data-integrity",
  "reliability",
  "production-readiness",
  "maintainability",
] as const;

export type ReviewFinding = Readonly<{
  category: (typeof reviewFindingCategories)[number];
  path: string;
  line: number;
  message: string;
}>;

export type AgentOutputs = {
  developer: Readonly<{ edits: readonly FileEdit[] }>;
  reviewer: Readonly<{
    verdict: "approve" | "request-changes";
    findings: readonly ReviewFinding[];
  }>;
  qa: Readonly<{ testPlan: readonly string[] }>;
};

export type AgentCall =
  | Readonly<{ tool: "read-game-file"; path: string }>
  | Readonly<{ tool: "read-candidate-diff" }>
  | Readonly<{ tool: "observe-candidate" }>;

function fields(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Expected an agent response object");
  }

  const record: Record<string, unknown> = Object.fromEntries(
    Object.entries(value),
  );
  if (
    Object.keys(record).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(record, key))
  ) {
    throw new Error("Unexpected agent response fields");
  }

  return record;
}

function text(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("Expected non-empty agent text");
  }
  return value;
}

function items<T>(value: unknown, parse: (item: unknown) => T): T[] {
  if (!Array.isArray(value)) {
    throw new Error("Expected an agent response list");
  }
  return value.map(parse);
}

export function parseAgentCall(value: unknown): AgentCall {
  const tool =
    typeof value === "object" && value !== null && "tool" in value
      ? value.tool
      : null;

  switch (tool) {
    case "read-game-file":
      return { tool, path: text(fields(value, ["tool", "path"])["path"]) };
    case "read-candidate-diff":
    case "observe-candidate":
      fields(value, ["tool"]);
      return { tool };
    default:
      throw new Error("Unknown agent tool");
  }
}

function fileEdit(value: unknown): FileEdit {
  const { path, content } = fields(value, ["path", "content"]);
  if (content !== null && typeof content !== "string") {
    throw new Error("Expected file text or null for deletion");
  }
  return { path: text(path), content };
}

function finding(value: unknown): ReviewFinding {
  const { category, path, line, message } = fields(value, [
    "category",
    "path",
    "line",
    "message",
  ]);
  if (typeof line !== "number" || !Number.isSafeInteger(line) || line < 1) {
    throw new Error("Expected a positive review line number");
  }
  const supportedCategory = reviewFindingCategories.find(
    (allowed) => allowed === category,
  );
  if (!supportedCategory)
    throw new Error("Expected a substantive review finding category");
  return {
    category: supportedCategory,
    path: text(path),
    line,
    message: text(message),
  };
}

export const parseAgentOutput: {
  [Role in AgentRole]: (value: unknown) => AgentOutputs[Role];
} = {
  developer(value) {
    const edits = items(fields(value, ["edits"])["edits"], fileEdit);
    if (
      !edits.length ||
      new Set(edits.map(({ path }) => path)).size !== edits.length
    ) {
      throw new Error(
        "Expected a non-empty patch without duplicate file edits",
      );
    }
    return { edits };
  },
  reviewer(value) {
    const { verdict, findings } = fields(value, ["verdict", "findings"]);
    if (verdict !== "approve" && verdict !== "request-changes") {
      throw new Error("Expected a review verdict");
    }
    const parsed = items(findings, finding);
    if (verdict === "request-changes" && !parsed.length) {
      throw new Error("A request for changes needs a finding");
    }
    if (verdict === "approve" && parsed.length) {
      throw new Error("Approval requires an empty list of blocking findings");
    }
    return { verdict, findings: parsed };
  },
  qa(value) {
    const testPlan = items(fields(value, ["testPlan"])["testPlan"], text);
    if (!testPlan.length) {
      throw new Error("QA needs a test plan");
    }
    return { testPlan };
  },
};

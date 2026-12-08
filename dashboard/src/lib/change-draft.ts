import type { IntakeConversation } from "@ai-dflow/agents/intake";
import { asRecord, isTaskId } from "@ai-dflow/contracts/change-request";
import {
  changeRequestKinds,
  changeRequestLimits,
  parseChangeRequest,
  type AcceptedChangeRequest,
  type ChangeRequest,
  type EngineerChangeKind,
} from "@ai-dflow/contracts/intake";
import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";

const localSigningKey = randomBytes(32);
const draftLifetimeMs = 30 * 60 * 1000;
const confirmationLifetimeMs = 7 * 24 * 60 * 60 * 1000;

function sign(purpose: string, value: string): string {
  const key =
    process.env["CHANGE_REQUEST_SIGNING_SECRET"] ||
    process.env["SUPABASE_SECRET_KEY"];
  if (!key && process.env["NODE_ENV"] === "production") {
    throw new Error("Change request signing is not configured");
  }
  return createHmac("sha256", key || localSigningKey)
    .update(purpose + "\n" + value)
    .digest("base64url");
}

function matches(expected: string, actual: string): boolean {
  const left = Buffer.from(expected);
  const right = Buffer.from(actual);
  return left.length === right.length && timingSafeEqual(left, right);
}

type RequestMetadata = Readonly<{ taskId: string; submittedAt: number }>;

export function newRequestMetadata(): RequestMetadata {
  return { taskId: randomUUID(), submittedAt: Date.now() };
}

type TokenPurpose = "authorized-draft" | "intake-conversation";

function sealRequest(purpose: TokenPurpose, data: object): string {
  const payload = Buffer.from(JSON.stringify(data)).toString("base64url");
  const contents = Date.now() + "." + payload;
  return contents + "." + sign(purpose, contents);
}

function readRequest(purpose: TokenPurpose, token: string) {
  const [issued, payload, signature, extra] = token.split(".");
  const timestamp = Number(issued);
  const now = Date.now();
  if (
    !issued ||
    !/^\d{13}$/.test(issued) ||
    !payload ||
    !signature ||
    extra !== undefined ||
    timestamp > now ||
    timestamp + draftLifetimeMs < now ||
    !matches(sign(purpose, issued + "." + payload), signature)
  )
    return null;

  try {
    const data = asRecord(
      JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as unknown,
    );
    const { taskId, submittedAt } = data ?? {};
    return data &&
      isTaskId(taskId) &&
      typeof submittedAt === "number" &&
      Number.isSafeInteger(submittedAt) &&
      submittedAt > 0 &&
      submittedAt <= timestamp &&
      submittedAt + draftLifetimeMs >= now
      ? { data, metadata: { taskId, submittedAt }, analyzedAt: timestamp }
      : null;
  } catch {
    return null;
  }
}

export function sealDraft(
  request: ChangeRequest,
  metadata = newRequestMetadata(),
): string {
  return sealRequest("authorized-draft", { ...metadata, request });
}

export function readDraft(token: string) {
  const draft = readRequest("authorized-draft", token);
  const request = parseChangeRequest(draft?.data["request"]);
  return draft && request
    ? { metadata: draft.metadata, analyzedAt: draft.analyzedAt, request }
    : null;
}

export function sealConversation(
  conversation: IntakeConversation,
  metadata: RequestMetadata,
  draftToken?: string,
): string {
  return sealRequest("intake-conversation", {
    ...metadata,
    ...conversation,
    draft: draftToken
      ? createHash("sha256").update(draftToken).digest("hex")
      : null,
  });
}

export function readConversation(token: string, draftToken?: string) {
  const result = readRequest("intake-conversation", token);
  if (!result) return null;
  const { proposal, question, engineerKind, draft } = result.data;
  const expectedDraft = draftToken
    ? createHash("sha256").update(draftToken).digest("hex")
    : null;
  if (
    draft !== expectedDraft ||
    typeof proposal !== "string" ||
    proposal.length > changeRequestLimits.proposal ||
    typeof question !== "string" ||
    !question ||
    question.length > 250 ||
    (engineerKind !== null &&
      (typeof engineerKind !== "string" ||
        engineerKind === "scoped-game-change" ||
        engineerKind === "unsure" ||
        !Object.hasOwn(changeRequestKinds, engineerKind)))
  )
    return null;
  return {
    metadata: result.metadata,
    conversation: {
      proposal,
      question,
      engineerKind: engineerKind as EngineerChangeKind | null,
    },
  };
}

function confirmationContents(
  request: AcceptedChangeRequest,
  repo: string,
  issued: string,
) {
  return JSON.stringify([
    issued,
    repo.toLowerCase(),
    request.version,
    request.kind,
    request.title,
    request.proposal,
    request.criteria,
    request.story,
  ]);
}

export function sealConfirmation(
  request: AcceptedChangeRequest,
  repo: string,
): string {
  const issued = String(Date.now());
  return (
    issued +
    "." +
    sign("confirmed-issue", confirmationContents(request, repo, issued))
  );
}

export function confirmedStoryTime(
  request: AcceptedChangeRequest,
  repo: string,
  token: string,
  issueCreatedAt: number,
): string | null {
  const [issued, signature, extra] = token.split(".");
  const timestamp = Number(issued);
  const valid =
    issued &&
    /^\d{13}$/.test(issued) &&
    signature &&
    extra === undefined &&
    timestamp <= Date.now() &&
    issueCreatedAt >= timestamp - 1000 &&
    issueCreatedAt <= timestamp + confirmationLifetimeMs &&
    matches(
      sign("confirmed-issue", confirmationContents(request, repo, issued)),
      signature,
    );
  return valid ? new Date(timestamp).toISOString() : null;
}

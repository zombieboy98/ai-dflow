"use client";

import {
  deliveryStatus,
  projectDeliveryFlow,
  type DeliveryProgress,
} from "../lib/delivery-progress";
import { DeliverySteps } from "./delivery-steps";

import {
  ACTIVE_CHANGE_REPLY,
  changeChatMessageLimit,
  DECLINED_CHANGE_REPLY,
  type IntakeResponse,
} from "@ai-dflow/contracts/intake";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
  type SubmitEvent,
} from "react";

type Draft = Extract<IntakeResponse, { draftToken: string }>;
type Saved = Extract<IntakeResponse, { status: "saved" }>;
type Approval = "waiting" | "approved" | "rejected";
type ChatEntry = Readonly<{ speaker: "You" | "Assistant"; text: string }>;
type ChatAction =
  | Readonly<{ action: "chat"; message: string; conversationToken?: string }>
  | Readonly<{
      action: "revise";
      draftToken: string;
      message: string;
      conversationToken?: string;
    }>
  | Readonly<{ action: "confirm"; draftToken: string }>;

const greeting: ChatEntry = {
  speaker: "Assistant",
  text: "What would you like to change in Pocket Courier? Tell me what should happen or describe a bug you found.",
};

export function SuggestChange({
  onTaskBoardChange,
  engineer,
}: Readonly<{ onTaskBoardChange: () => void; engineer: boolean }>) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const statusVersion = useRef(0);
  const previousBoard = useRef<string | null>(null);
  const trackedTask = useRef<string | undefined>(undefined);
  const [progress, setProgress] = useState<DeliveryProgress | null>(null);
  const [availability, setAvailability] = useState<
    "checking" | "open" | "active" | "unavailable"
  >("checking");
  const [messages, setMessages] = useState<ChatEntry[]>([greeting]);
  const [conversationToken, setConversationToken] = useState<string>();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [reviewFeedback, setReviewFeedback] = useState("");
  const [approval, setApproval] = useState<Approval | null>(null);
  const [intake, setIntake] = useState<
    "Accepted" | "Engineer review" | "Rejected" | null
  >(null);
  const [retryingReview, setRetryingReview] = useState(false);
  const [resumingDeveloper, setResumingDeveloper] = useState(false);
  const [resumingQa, setResumingQa] = useState(false);
  const [qaResumeMessage, setQaResumeMessage] = useState<{
    head: string;
    message: string;
  } | null>(null);
  const [developerResumeMessage, setDeveloperResumeMessage] = useState<{
    taskId: string;
    message: string;
  } | null>(null);
  const [reviewRetryMessage, setReviewRetryMessage] = useState<{
    head: string;
    message: string;
  } | null>(null);
  const [pending, startTransition] = useTransition();

  const blocked = availability !== "open";
  const showReview = Boolean(draft && reviewing && availability !== "active");
  const refreshAvailability = useCallback(async () => {
    const version = ++statusVersion.current;
    let next: "open" | "active" | "unavailable" = "unavailable";
    let nextProgress: DeliveryProgress | null = null;
    try {
      const previous = trackedTask.current;
      const url = previous
        ? `/api/change-requests?previous=${encodeURIComponent(previous)}`
        : "/api/change-requests";
      const response = await fetch(url, {
        cache: "no-store",
        signal: AbortSignal.timeout(3500),
      });
      const status = (await response.json()) as {
        active?: boolean;
        progress?: DeliveryProgress | null;
      };
      if (response.ok && typeof status.active === "boolean") {
        next = status.active ? "active" : "open";
        nextProgress = status.progress ?? null;
      }
    } catch {
      next = "unavailable";
    }
    if (version !== statusVersion.current) return;
    setAvailability(next);
    if (next === "unavailable") return;
    trackedTask.current = nextProgress?.taskId;
    setProgress(nextProgress);
    const returnedToWaiting =
      next === "open" &&
      previousBoard.current !== null &&
      previousBoard.current !== "open";
    if (returnedToWaiting) {
      setSaved(null);
      setApproval((previous) => (previous === "approved" ? null : previous));
      setIntake(null);
    }
    const board = nextProgress ? JSON.stringify(nextProgress) : next;
    if (previousBoard.current !== null && previousBoard.current !== board)
      onTaskBoardChange();
    previousBoard.current = board;
  }, [onTaskBoardChange]);

  useEffect(() => {
    const timer = window.setTimeout(() => void refreshAvailability(), 0);
    return () => window.clearTimeout(timer);
  }, [refreshAvailability]);

  useEffect(() => {
    const timer = window.setInterval(
      () => {
        if (document.visibilityState === "visible") void refreshAvailability();
      },
      availability === "active" ? 4000 : 12000,
    );
    return () => window.clearInterval(timer);
  }, [availability, refreshAvailability]);

  useEffect(() => {
    if (transcript.current)
      transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [messages, showReview, pending]);

  useEffect(() => {
    if (!dialog.current?.open) return;
    (showReview || saved ? heading.current : composer.current)?.focus({
      preventScroll: true,
    });
  }, [showReview, saved]);

  function assistantReply(text: string) {
    setMessages((history) => [...history, { speaker: "Assistant", text }]);
  }

  function reset() {
    setMessages([greeting]);
    setConversationToken(undefined);
    setDraft(null);
    setReviewing(false);
    setSaved(null);
    setReviewFeedback("");
    setApproval(null);
    setIntake(null);
  }

  function send(data: ChatAction) {
    if (pending || blocked) return;
    if ("message" in data) {
      setMessages((history) => [
        ...history,
        { speaker: "You", text: data.message },
      ]);
    }
    setReviewFeedback("");
    startTransition(async () => {
      try {
        const response = await fetch("/api/change-requests", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        });
        const reply = (await response.json()) as IntakeResponse;
        if (reply === false) {
          setConversationToken(undefined);
          if (data.action === "chat") {
            setIntake("Rejected");
            setApproval(null);
          }
          if (data.action === "confirm")
            setReviewFeedback(DECLINED_CHANGE_REPLY);
          else assistantReply(DECLINED_CHANGE_REPLY);
        } else if ("draftToken" in reply) {
          setDraft(reply);
          setReviewing(true);
          setConversationToken(undefined);
          setIntake(
            reply.readiness === "needs-engineer-approval"
              ? "Engineer review"
              : "Accepted",
          );
          setApproval("waiting");
          assistantReply(
            data.action === "revise"
              ? "I updated the draft for you to review."
              : "I have enough detail. Review the task when you’re ready.",
          );
        } else if (reply.status === "saved") {
          statusVersion.current++;
          trackedTask.current = reply.taskId;
          previousBoard.current = "active";
          setAvailability("active");
          setSaved(reply);
          setDraft(null);
          setReviewing(false);
          setApproval("approved");
          onTaskBoardChange();
        } else if (reply.status === "expired") {
          reset();
          assistantReply(reply.message);
        } else if (data.action === "confirm") {
          setReviewFeedback(reply.message);
        } else {
          if (reply.status === "follow-up" && reply.conversationToken) {
            setConversationToken(reply.conversationToken);
            if (data.action === "chat") {
              setIntake(null);
              setApproval(null);
            }
          }
          assistantReply(reply.message);
        }
        if (reply && "status" in reply && reply.status === "busy")
          await refreshAvailability();
      } catch {
        const message =
          data.action === "confirm"
            ? "The task could not be saved. Try again in a moment."
            : "I couldn’t check that message. Try again in a moment.";
        if (data.action === "confirm") setReviewFeedback(message);
        else assistantReply(message);
      }
    });
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const input = new FormData(form).get("message");
    const message = typeof input === "string" ? input.trim() : "";
    if (!message || pending) return;
    send(
      draft
        ? {
            action: "revise",
            draftToken: draft.draftToken,
            message,
            ...(conversationToken ? { conversationToken } : {}),
          }
        : {
            action: "chat",
            message,
            ...(conversationToken ? { conversationToken } : {}),
          },
    );
    form.reset();
  }

  function modify() {
    setReviewing(false);
    assistantReply("What would you like to change in the draft?");
  }

  function reject() {
    reset();
    setApproval("rejected");
    assistantReply("Draft discarded. You can suggest a new change here.");
  }

  async function resumeDeveloper() {
    if (!progress?.canResumeDeveloper || resumingDeveloper) return;
    const { taskId } = progress;
    setResumingDeveloper(true);
    setDeveloperResumeMessage(null);
    try {
      const response = await fetch(
        `/api/tasks/${encodeURIComponent(taskId)}/developer`,
        { method: "POST", signal: AbortSignal.timeout(12000) },
      );
      const body = (await response.json()) as { message: string };
      setDeveloperResumeMessage({ taskId, message: body.message });
    } catch {
      setDeveloperResumeMessage({
        taskId,
        message:
          "Could not resume the Developer Agent. Check its status and try again.",
      });
    } finally {
      await refreshAvailability();
      setResumingDeveloper(false);
    }
  }

  const qaTarget = engineer ? progress?.qaResume : null;

  async function resumeQa() {
    if (!progress || qaTarget?.status !== "ready" || resumingQa) return;
    const { taskId } = progress;
    const { head } = qaTarget;
    setResumingQa(true);
    setQaResumeMessage(null);
    try {
      const response = await fetch(
        `/api/tasks/${encodeURIComponent(taskId)}/qa?head=${encodeURIComponent(head)}`,
        { method: "POST", signal: AbortSignal.timeout(12000) },
      );
      const body = (await response.json()) as { message: string };
      setQaResumeMessage({ head, message: body.message });
    } catch {
      setQaResumeMessage({
        head,
        message: "Could not resume QA. Check its status and try again.",
      });
    } finally {
      await refreshAvailability();
      setResumingQa(false);
    }
  }

  const retryTarget = progress?.codeReview;
  const showRetryMessage =
    reviewRetryMessage &&
    retryTarget?.head === reviewRetryMessage.head &&
    (retryTarget.status === "waiting" ||
      retryTarget.status === "failed" ||
      retryTarget.status === "queued");
  async function retryCodeReview() {
    if (!progress || !retryTarget?.canRetry || retryingReview) return;
    const { taskId } = progress;
    const { head } = retryTarget;
    setRetryingReview(true);
    setReviewRetryMessage(null);
    try {
      const response = await fetch(
        `/api/tasks/${encodeURIComponent(taskId)}/code-review?head=${encodeURIComponent(head)}`,
        {
          method: "POST",
          signal: AbortSignal.timeout(12000),
        },
      );
      const body = (await response.json()) as { message: string };
      setReviewRetryMessage({ head, message: body.message });
    } catch {
      setReviewRetryMessage({
        head,
        message: "Could not queue code review. Check its status and try again.",
      });
    } finally {
      await refreshAvailability();
      setRetryingReview(false);
    }
  }

  const flow = projectDeliveryFlow({
    progress,
    fallback: saved
      ? saved.readiness === "ai-ready"
        ? "ready"
        : "engineer"
      : "waiting",
    saving: pending && showReview,
    analyzing: pending && !showReview,
    conversation: Boolean(conversationToken),
    draft: Boolean(draft),
    analysis: intake,
    approval,
  });
  const flowStatus = deliveryStatus({
    progress,
    developer: flow.developer.detail,
    availability,
    analyzing: pending && !showReview,
    saving: pending && showReview,
    hasDraft: Boolean(draft),
    hasConversation: Boolean(conversationToken),
  });

  return (
    <>
      <section className="panel delivery-flow" aria-labelledby="flow-heading">
        <header className="delivery-flow-header">
          <div>
            <h2 id="flow-heading">Delivery flow</h2>
            <p role="status">{flowStatus}</p>
          </div>
          <button
            className="button"
            type="button"
            disabled={pending}
            onClick={() => {
              if (progress?.stage === "Released") {
                trackedTask.current = undefined;
                setProgress(null);
              }
              setAvailability((current) =>
                current === "active" ? current : "checking",
              );
              dialog.current?.showModal();
              void refreshAvailability();
              (showReview || saved ? heading.current : composer.current)?.focus(
                { preventScroll: true },
              );
              if (transcript.current)
                transcript.current.scrollTop = transcript.current.scrollHeight;
            }}
          >
            {availability === "active"
              ? "Suggest a change"
              : saved
                ? "View saved task"
                : showReview
                  ? "Review your draft"
                  : draft || conversationToken
                    ? "Continue chat"
                    : "Suggest a change"}
          </button>
        </header>
        <DeliverySteps
          progress={flow}
          timings={progress?.timings}
          taskId={progress?.taskId ?? saved?.taskId}
          actions={{
            ...(progress?.canResumeDeveloper && {
              developer: {
                label: "Resume Developer Agent",
                busy: resumingDeveloper,
                onClick: () => void resumeDeveloper(),
              },
            }),
            ...(qaTarget && {
              test: {
                label: qaTarget.status === "queued" ? "QA queued" : "Resume QA",
                busy: resumingQa,
                disabled: qaTarget.status === "queued",
                onClick: () => void resumeQa(),
              },
            }),
            ...(retryTarget?.canRetry && {
              review: {
                label: "Retry code review",
                busy: retryingReview,
                onClick: () => void retryCodeReview(),
              },
            }),
          }}
        />
        {developerResumeMessage?.taskId === progress?.taskId &&
        progress?.stage === "Todo" &&
        developerResumeMessage ? (
          <p className="flow-retry-message" role="status">
            {developerResumeMessage.message}
          </p>
        ) : null}
        {qaResumeMessage && qaResumeMessage.head === qaTarget?.head ? (
          <p className="flow-retry-message" role="status">
            {qaResumeMessage.message}
          </p>
        ) : null}
        {showRetryMessage ? (
          <p className="flow-retry-message" role="status">
            {reviewRetryMessage.message}
          </p>
        ) : null}
      </section>
      <dialog
        className="change-dialog"
        ref={dialog}
        aria-labelledby="change-heading"
        onClose={() => {
          if (saved) reset();
        }}
      >
        <div className="dialog-header">
          <h2 id="change-heading" ref={heading} tabIndex={-1}>
            {showReview
              ? "Review your task"
              : saved
                ? "Task saved"
                : "Suggest a change"}
          </h2>
          <button
            className="button close"
            type="button"
            onClick={() => dialog.current?.close()}
          >
            Close
          </button>
        </div>
        {draft && showReview ? (
          <>
            <section
              className="change-feedback change-review"
              aria-labelledby="draft-title"
              tabIndex={0}
            >
              <h3 id="draft-title">{draft.title}</h3>
              <p>
                <strong>As a</strong> {draft.story.asA}
              </p>
              <p>
                <strong>I want</strong> {draft.story.iWant}
              </p>
              <p>
                <strong>So that</strong> {draft.story.soThat}
              </p>
              <h4>Acceptance criteria</h4>
              <ul>
                {draft.criteria.map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
              {draft.readiness === "needs-engineer-approval" ? (
                <p>{draft.analysisSummary}</p>
              ) : null}
            </section>
            <div className="change-feedback" role="status">
              {reviewFeedback}
            </div>
            <div className="change-dialog-footer change-form-footer">
              <button
                className="button"
                type="button"
                disabled={pending || blocked}
                onClick={() =>
                  send({ action: "confirm", draftToken: draft.draftToken })
                }
              >
                {pending ? "Saving…" : "Approve task"}
              </button>
              <button
                className="button"
                type="button"
                disabled={pending}
                onClick={modify}
              >
                Modify in chat
              </button>
              <button
                className="button"
                type="button"
                disabled={pending}
                onClick={reject}
              >
                Reject task
              </button>
            </div>
          </>
        ) : saved ? (
          <>
            <p className="change-feedback" role="status">
              {saved.readiness === "ai-ready"
                ? "Your task is ready for the Dev Agent."
                : "Your task was saved and is waiting for engineer approval."}
            </p>
          </>
        ) : (
          <>
            <div
              className="change-chat"
              ref={transcript}
              role="log"
              aria-label="Change request chat"
              tabIndex={0}
            >
              {blocked ? (
                <p role="status">
                  {availability === "active"
                    ? ACTIVE_CHANGE_REPLY
                    : availability === "checking"
                      ? "Checking for an active change…"
                      : "Change request intake is temporarily unavailable. Try again later."}
                </p>
              ) : (
                messages.map(({ speaker, text }, index) => (
                  <div
                    className="change-chat-message"
                    key={index}
                    data-speaker={speaker}
                  >
                    <strong>{speaker}</strong>
                    <p>{text}</p>
                  </div>
                ))
              )}
              {pending ? <p role="status">Checking your message…</p> : null}
            </div>
            <form
              className="change-form change-dialog-footer"
              onSubmit={submit}
            >
              <fieldset className="change-fields" disabled={pending || blocked}>
                <div className="change-chat-input">
                  <label>
                    Message
                    <textarea
                      ref={composer}
                      name="message"
                      rows={2}
                      maxLength={changeChatMessageLimit}
                      placeholder={
                        draft
                          ? "Add a criterion: Undo restores the move count."
                          : "Describe a game change or bug…"
                      }
                      required
                    />
                  </label>
                  <button className="button" type="submit">
                    Send
                  </button>
                </div>
                {draft ? (
                  <div className="change-form-footer">
                    <button
                      className="button"
                      type="button"
                      onClick={() => setReviewing(true)}
                    >
                      Review current draft
                    </button>
                  </div>
                ) : conversationToken ? (
                  <div className="change-form-footer">
                    <button className="button" type="button" onClick={reset}>
                      Start over
                    </button>
                  </div>
                ) : null}
              </fieldset>
            </form>
          </>
        )}
      </dialog>
    </>
  );
}

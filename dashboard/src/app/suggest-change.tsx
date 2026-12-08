"use client";

import { useRouter } from "next/navigation";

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

const steps = [
  "Change request",
  "Analysis",
  "Your approval",
  "Task creation",
  "Developer agent",
  "Pull request",
  "Review",
  "QA",
  "Merge",
  "Build",
  "Release",
] as const;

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

export function SuggestChange() {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const statusVersion = useRef(0);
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
  const [pending, startTransition] = useTransition();

  const blocked = availability !== "open";
  const showReview = Boolean(draft && reviewing && availability !== "active");
  const refreshAvailability = useCallback(async () => {
    const version = ++statusVersion.current;
    let next: "open" | "active" | "unavailable" = "unavailable";
    try {
      const response = await fetch("/api/change-requests", {
        cache: "no-store",
        signal: AbortSignal.timeout(6000),
      });
      const status = (await response.json()) as { active?: boolean };
      if (response.ok && typeof status.active === "boolean")
        next = status.active ? "active" : "open";
    } catch {
      next = "unavailable";
    }
    if (version === statusVersion.current) setAvailability(next);
  }, []);

  useEffect(() => {
    void refreshAvailability();
  }, [refreshAvailability]);

  useEffect(() => {
    if (availability !== "active") return;
    const timer = window.setInterval(() => {
      void refreshAvailability();
    }, 10000);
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
          setAvailability("active");
          setSaved(reply);
          setDraft(null);
          setReviewing(false);
          setApproval("approved");
          router.refresh();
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

  const flowStatus = pending
    ? showReview
      ? "Saving your approved task"
      : "Analyzing a change request"
    : availability === "active" && !saved
      ? "A change is in progress"
      : availability === "checking" && !saved
        ? "Checking for an active change"
        : availability === "unavailable" && !saved
          ? "Change request intake is unavailable"
          : saved
            ? saved.readiness === "ai-ready"
              ? "Ready for the Dev Agent"
              : "Waiting for engineer approval"
            : draft
              ? "Waiting for your approval"
              : conversationToken
                ? "Waiting for more details"
                : "Waiting for a change request";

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
        <ol aria-label="Software delivery steps">
          {steps.map((step) => {
            let detail = "Pending";
            if (step === "Change request")
              detail =
                pending || intake || conversationToken ? "Received" : "Waiting";
            if (step === "Analysis")
              detail =
                pending && !showReview
                  ? "In progress"
                  : (intake ??
                    (conversationToken ? "Needs details" : "Pending"));
            if (step === "Your approval") {
              detail =
                approval === "waiting"
                  ? "Waiting"
                  : approval === "approved"
                    ? "Approved"
                    : approval === "rejected"
                      ? "Rejected"
                      : "Pending";
            }
            if (step === "Task creation")
              detail =
                saved || availability === "active"
                  ? "Saved"
                  : pending && showReview
                    ? "In progress"
                    : "Pending";
            if (step === "Developer agent" && saved)
              detail =
                saved.readiness === "ai-ready" ? "Ready" : "Engineer approval";
            return (
              <li
                key={step}
                data-status={detail}
                aria-current={detail === "In progress" ? "step" : undefined}
              >
                <span>{step}</span>
                <small>{detail}</small>
              </li>
            );
          })}
        </ol>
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

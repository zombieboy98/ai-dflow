"use client";

import {
  changeRequestKinds,
  changeRequestLimits,
  type IntakeAssessment,
  type IntakeResponse,
} from "@ai-dflow/contracts/intake";
import { useRef, useState, useTransition, type SubmitEvent } from "react";

const networkError: IntakeResponse = {
  status: "error",
  message: "The change request could not be checked. Try again in a moment.",
};

const steps = [
  "Change request",
  "Analysis",
  "Task creation",
  "Developer agent",
  "Pull request",
  "Review",
  "QA",
  "Merge",
  "Build",
  "Release",
] as const;

export function SuggestChange() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [result, setResult] = useState<IntakeResponse | null>(null);
  const [lastAssessment, setLastAssessment] = useState<IntakeAssessment | null>(
    null,
  );
  const [pending, startTransition] = useTransition();

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));

    startTransition(async () => {
      setResult(null);
      try {
        const response = await fetch("/api/change-requests", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        });
        const reply = (await response.json()) as IntakeResponse;
        if (reply.status === "assessed") {
          setLastAssessment(reply.assessment);
        }
        setResult(reply);
      } catch {
        setResult(networkError);
      }
    });
  }

  return (
    <>
      <section className="panel delivery-flow" aria-labelledby="flow-heading">
        <header className="delivery-flow-header">
          <div>
            <h2 id="flow-heading">Delivery flow</h2>
            <p role="status">
              {pending
                ? "Analyzing a change request"
                : "Waiting for a change request"}
            </p>
          </div>
          <button
            className="button"
            type="button"
            disabled={pending}
            onClick={() => dialog.current?.showModal()}
          >
            Suggest a change
          </button>
        </header>
        <ol aria-label="Software delivery steps">
          {steps.map((step) => {
            let detail = "Pending";
            if (step === "Change request") {
              detail = pending || lastAssessment ? "Received" : "Waiting";
            } else if (step === "Analysis") {
              detail = pending
                ? "In progress"
                : lastAssessment?.decision === "needs-engineer"
                  ? "Engineer review"
                  : lastAssessment?.kind
                    ? "Cleared"
                    : lastAssessment
                      ? "Ended"
                      : "Pending";
            } else if (
              step === "Task creation" &&
              !pending &&
              lastAssessment?.kind
            ) {
              detail = "Awaiting GitHub";
            }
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
        {lastAssessment && !pending ? (
          <p className="delivery-flow-result">{lastAssessment.message}</p>
        ) : null}
      </section>
      <dialog
        className="change-dialog"
        ref={dialog}
        aria-labelledby="change-heading"
      >
        <div className="dialog-header">
          <h2 id="change-heading">Suggest a change</h2>
          <button
            className="button close"
            type="button"
            onClick={() => dialog.current?.close()}
          >
            Close
          </button>
        </div>
        <form
          className="change-form"
          onSubmit={submit}
          onChange={() => setResult(null)}
        >
          <fieldset className="change-fields" disabled={pending}>
            <label>
              Title
              <input
                name="title"
                type="text"
                maxLength={changeRequestLimits.title}
                required
              />
            </label>
            <label>
              Kind of change
              <select name="kind" defaultValue="scoped-game-change">
                {Object.entries(changeRequestKinds).map(([kind, label]) => (
                  <option key={kind} value={kind}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              What should change?
              <textarea
                name="proposal"
                rows={3}
                maxLength={changeRequestLimits.proposal}
                required
              />
            </label>
            <label>
              How can we tell it works?
              <textarea
                name="acceptance"
                rows={2}
                maxLength={changeRequestLimits.acceptance}
                required
              />
            </label>
            <div className="change-form-footer">
              <button className="button" type="submit" disabled={pending}>
                {pending ? "Checking…" : "Check request"}
              </button>
              <small>One check per minute</small>
            </div>
          </fieldset>
        </form>
        <div className="change-feedback" role="status">
          {result?.status === "assessed" ? (
            <>
              <strong>{result.assessment.message}</strong>
              <ul>
                {result.assessment.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
              {result.issueUrl ? (
                <a className="button" href={result.issueUrl} rel="noreferrer">
                  {result.assessment.decision === "needs-engineer"
                    ? "Submit for engineer review"
                    : "Continue to GitHub"}
                </a>
              ) : result.assessment.decision === "eligible" ? (
                <p>
                  This demo needs a connected GitHub repository to open the
                  issue form.
                </p>
              ) : null}
            </>
          ) : result ? (
            <p>{result.message}</p>
          ) : null}
        </div>
      </dialog>
    </>
  );
}

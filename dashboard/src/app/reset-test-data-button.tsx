"use client";

import { useActionState, useRef } from "react";
import { resetTestDataAction } from "./reset-test-data-action";

export function ResetTestDataButton({
  onReset,
}: Readonly<{ onReset: () => void }>) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [result, submit, pending] = useActionState(
    async (
      previous: Awaited<ReturnType<typeof resetTestDataAction>> | null,
      form: FormData,
    ) => {
      const next = await resetTestDataAction(previous, form);
      if (next.ok) {
        dialog.current?.close();
        onReset();
      }
      return next;
    },
    null,
  );

  return (
    <>
      <button
        className="button"
        type="button"
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        Reset test data
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="reset-test-data-title"
        aria-describedby="reset-test-data-description"
        onCancel={(event) => {
          if (pending) event.preventDefault();
        }}
      >
        <h2 id="reset-test-data-title">Reset test data?</h2>
        <p id="reset-test-data-description" className="dialog-status">
          This permanently clears every task, change request, QA result, and
          workflow event. Stop any running GitHub Actions jobs first. Close
          leftover pull requests in GitHub.
        </p>
        <form action={submit} className="change-form">
          <fieldset className="change-fields" disabled={pending}>
            <label>
              Type RESET to confirm
              <input
                type="text"
                name="confirmation"
                pattern="RESET"
                autoComplete="off"
                required
              />
            </label>
            <div className="change-form-footer">
              <button
                className="button"
                type="button"
                onClick={() => dialog.current?.close()}
              >
                Cancel
              </button>
              <button className="button button-danger" type="submit">
                {pending ? "Resetting…" : "Wipe test data"}
              </button>
            </div>
          </fieldset>
        </form>
        {result && !result.ok ? (
          <p className="change-feedback" role="alert">
            {result.message}
          </p>
        ) : null}
      </dialog>
    </>
  );
}

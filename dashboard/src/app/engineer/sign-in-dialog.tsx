"use client";

import { useRef } from "react";
import { EngineerForm } from "./action-form";
import { signInEngineer } from "./actions";

export function EngineerSignInDialog() {
  const dialog = useRef<HTMLDialogElement>(null);

  function open() {
    dialog.current?.showModal();
    dialog.current?.querySelector("input")?.focus();
  }

  return (
    <>
      <button
        className="button"
        type="button"
        aria-haspopup="dialog"
        onClick={open}
      >
        Engineer sign-in
      </button>
      <dialog ref={dialog} aria-labelledby="engineer-sign-in-title">
        <div className="dialog-header">
          <h2 id="engineer-sign-in-title">Engineer sign-in</h2>
          <button
            className="button"
            type="button"
            onClick={() => dialog.current?.close()}
          >
            Close
          </button>
        </div>
        <EngineerForm action={signInEngineer} label="Sign in as engineer">
          <label>
            Password
            <input
              type="password"
              name="password"
              autoComplete="current-password"
              required
            />
          </label>
        </EngineerForm>
      </dialog>
    </>
  );
}

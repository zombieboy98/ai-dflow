"use client";

import {
  startTransition,
  useActionState,
  type ReactNode,
  type SubmitEvent,
} from "react";

export function EngineerForm({
  action,
  label,
  children,
}: Readonly<{
  action: (previous: string, form: FormData) => Promise<string>;
  label: string;
  children?: ReactNode;
}>) {
  const [error, submit, pending] = useActionState(action, "");

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => submit(data));
  }

  return (
    <form className="change-form" onSubmit={handleSubmit}>
      <fieldset className="change-fields" disabled={pending}>
        {children}
        <div>
          <button className="button" type="submit">
            {pending ? "Working…" : label}
          </button>
        </div>
      </fieldset>
      {error ? (
        <p className="change-feedback" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}

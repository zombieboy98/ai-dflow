import { queryValue } from "./postgres.ts";

export function claimEngineerSignIn(visitorKey: string) {
  return queryValue(
    (sql) =>
      sql<
        { value: boolean }[]
      >`select public.claim_engineer_sign_in(${visitorKey}) as value`,
  );
}

"use server";

import { isEngineer } from "../lib/engineer-session";
import { DeliveryDatabaseError } from "../services/postgres";
import { resetTestData } from "../services/test-data-service";

type ResetResult =
  Readonly<{ ok: true }> | Readonly<{ ok: false; message: string }>;

export async function resetTestDataAction(
  _previous: ResetResult | null,
  form: FormData,
): Promise<ResetResult> {
  if (!(await isEngineer()))
    return { ok: false, message: "Sign in as an engineer to reset test data." };
  if (form.get("confirmation") !== "RESET")
    return { ok: false, message: "Type RESET to confirm." };

  try {
    await resetTestData();
    return { ok: true };
  } catch (error) {
    if (
      error instanceof DeliveryDatabaseError &&
      (error.code === "55P03" || error.code === "40P01")
    )
      return {
        ok: false,
        message: "The database is busy. Try the reset again.",
      };
    return { ok: false, message: "Test data could not be reset." };
  }
}

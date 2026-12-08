import { asRecord } from "@ai-dflow/contracts/change-request";

export class DeliveryDatabaseError extends Error {
  constructor(readonly code: string | undefined) {
    super("The workflow database could not complete the request.");
  }
}

export async function deliveryRpc(
  method:
    | "get_active_change_request"
    | "create_delivery_task"
    | "approve_engineer_change"
    | "mark_change_ai_ready"
    | "claim_engineer_sign_in",
  args: Record<string, unknown> = {},
): Promise<unknown> {
  const projectUrl = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_SECRET_KEY"];
  if (!projectUrl || !key?.startsWith("sb_secret_"))
    throw new DeliveryDatabaseError(undefined);

  const url = new URL(projectUrl);
  if (url.protocol !== "https:" || url.username || url.password)
    throw new DeliveryDatabaseError(undefined);
  const result = await fetch(new URL(`/rest/v1/rpc/${method}`, url), {
    method: "POST",
    headers: { apikey: key, "content-type": "application/json" },
    body: JSON.stringify(args),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  const body: unknown = await result.json();
  if (!result.ok) {
    const code = asRecord(body)?.["code"];
    throw new DeliveryDatabaseError(
      typeof code === "string" ? code : undefined,
    );
  }
  return body;
}

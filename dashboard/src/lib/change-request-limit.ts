import { createHash, createHmac, randomUUID } from "node:crypto";
import { isIP } from "node:net";

const cooldownSeconds = 60;
const localCooldowns = new Map<string, number>();
let locallyActive = false;

type Claim =
  | Readonly<{ status: "claimed"; release: () => void | Promise<void> }>
  | Readonly<{ status: "limited"; retryAfter: number }>
  | Readonly<{ status: "busy" }>;

export async function claimChangeRequest(
  headers: Headers,
  turnToken?: string,
): Promise<Claim> {
  const turn = turnToken
    ? createHash("sha256").update(turnToken).digest("hex")
    : null;
  if (
    process.env["VERCEL"] !== "1" &&
    process.env["NODE_ENV"] !== "production"
  ) {
    if (locallyActive) {
      return { status: "busy" };
    }

    const now = Date.now();
    for (const [key, nextAt] of localCooldowns) {
      if (nextAt <= now) localCooldowns.delete(key);
    }
    const key = turn ?? "new-conversation";
    const remaining = Math.ceil(((localCooldowns.get(key) ?? 0) - now) / 1000);
    if (remaining > 0) {
      return { status: "limited", retryAfter: remaining };
    }

    localCooldowns.set(key, now + cooldownSeconds * 1000);
    locallyActive = true;
    return {
      status: "claimed",
      release: () => {
        locallyActive = false;
      },
    };
  }

  const ip = headers.get("x-vercel-forwarded-for")?.trim();
  const database = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_SECRET_KEY"];
  if (
    process.env["VERCEL"] !== "1" ||
    !ip ||
    !isIP(ip) ||
    !database ||
    !key?.startsWith("sb_secret_")
  ) {
    throw new Error("The hosted change request limiter is unavailable");
  }

  const origin = new URL(database);
  if (origin.protocol !== "https:" || origin.username || origin.password) {
    throw new Error("SUPABASE_URL must be an HTTPS project URL");
  }

  const address = isIP(ip) === 6 ? new URL(`https://[${ip}]`).hostname : ip;
  const visitor = createHmac("sha256", key)
    .update(
      turn ? `change-request-turn-v1:${turn}` : `change-request-v1:${address}`,
    )
    .digest("hex");
  const claim = randomUUID();
  const rpcHeaders = { apikey: key, "content-type": "application/json" };

  async function call(
    functionName: "claim_change_request" | "release_change_request",
    body: Record<string, string>,
  ) {
    const result = await fetch(
      new URL(`/rest/v1/rpc/${functionName}`, origin),
      {
        method: "POST",
        headers: rpcHeaders,
        body: JSON.stringify(body),
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!result.ok) {
      throw new Error(
        "The hosted change request limiter did not accept the request",
      );
    }
    return result;
  }

  const result = await call("claim_change_request", {
    visitor_key: visitor,
    claim_id: claim,
  });
  const retryAfter: unknown = await result.json();
  if (
    typeof retryAfter !== "number" ||
    !Number.isInteger(retryAfter) ||
    retryAfter < -1 ||
    retryAfter > cooldownSeconds
  ) {
    throw new Error(
      "The hosted change request limiter returned an invalid result",
    );
  }
  if (retryAfter === -1) {
    return { status: "busy" };
  }
  if (retryAfter > 0) {
    return { status: "limited", retryAfter };
  }

  return {
    status: "claimed",
    async release() {
      await call("release_change_request", { claim_id: claim });
    },
  };
}

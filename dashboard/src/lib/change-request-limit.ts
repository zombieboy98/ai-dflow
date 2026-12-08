import { createHash, createHmac, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import {
  claimAnalysis,
  hasActiveTask,
  releaseAnalysis,
} from "../services/change-request-service";

const cooldownSeconds = 60;
const localCooldowns = new Map<string, number>();
let locallyActive = false;

type Claim =
  | Readonly<{ status: "claimed"; release: () => void | Promise<void> }>
  | Readonly<{ status: "limited"; retryAfter: number }>
  | Readonly<{ status: "busy" }>;

function isLocalDevelopment() {
  return (
    process.env["VERCEL"] !== "1" && process.env["NODE_ENV"] !== "production"
  );
}

function usesLocalIntake() {
  return isLocalDevelopment() && !process.env["DATABASE_URL"];
}

export async function hasActiveDeliveryTask(): Promise<boolean> {
  if (usesLocalIntake()) return false;
  const active = await hasActiveTask();
  if (typeof active !== "boolean") throw new Error("Invalid task availability");
  return active;
}

export async function claimChangeRequest(
  headers: Headers,
  turnToken?: string,
): Promise<Claim> {
  const turn = turnToken
    ? createHash("sha256").update(turnToken).digest("hex")
    : null;
  if (usesLocalIntake()) {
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

  const ip = isLocalDevelopment()
    ? "127.0.0.1"
    : headers.get("x-vercel-forwarded-for")?.trim();
  const key =
    process.env["CHANGE_REQUEST_SIGNING_SECRET"] || process.env["DATABASE_URL"];
  if (
    (!isLocalDevelopment() && process.env["VERCEL"] !== "1") ||
    !ip ||
    !isIP(ip) ||
    !key
  ) {
    throw new Error("The hosted change request limiter is unavailable");
  }

  const address = isIP(ip) === 6 ? new URL(`https://[${ip}]`).hostname : ip;
  const visitor = createHmac("sha256", key)
    .update(
      turn ? `change-request-turn-v1:${turn}` : `change-request-v1:${address}`,
    )
    .digest("hex");
  const claim = randomUUID();
  const retryAfter = await claimAnalysis(visitor, claim);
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
      await releaseAnalysis(claim);
    },
  };
}

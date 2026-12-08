import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { isIP } from "node:net";
import { cookies, headers } from "next/headers";
import { deliveryRpc } from "./delivery-db";

const engineerCookie = "dflow-engineer";
const sessionSeconds = 60 * 60 * 8;
let nextLocalAttempt = 0;

function password(): string | undefined {
  return process.env["ENGINEER_PASSWORD"] || undefined;
}

function equal(left: string, right: string): boolean {
  const hash = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(hash(left), hash(right));
}

function signature(payload: string, currentPassword: string): string {
  const key =
    process.env["ENGINEER_SESSION_SECRET"] ||
    process.env["SUPABASE_SECRET_KEY"] ||
    currentPassword;
  const versionedKey = createHmac("sha256", key)
    .update("engineer-session:" + currentPassword)
    .digest();
  return createHmac("sha256", versionedKey).update(payload).digest("base64url");
}

export async function isEngineer(): Promise<boolean> {
  const currentPassword = password();
  const value = (await cookies()).get(engineerCookie)?.value;
  if (!currentPassword || !value || value.length > 130) return false;

  const [expiresAt, nonce, mac, extra] = value.split(".");
  if (
    !expiresAt ||
    !nonce ||
    !mac ||
    extra !== undefined ||
    !/^\d{13}$/.test(expiresAt) ||
    !/^[a-f0-9-]{36}$/.test(nonce) ||
    Number(expiresAt) <= Date.now()
  )
    return false;
  return equal(signature(expiresAt + "." + nonce, currentPassword), mac);
}

export async function openEngineerSession(
  entered: string,
): Promise<"accepted" | "denied" | "limited" | "unavailable"> {
  const currentPassword = password();
  if (!currentPassword) return "unavailable";
  if (!entered || entered.length > 1024) return "denied";

  try {
    if (!(await claimSignIn(currentPassword))) return "limited";
  } catch {
    return "unavailable";
  }
  if (!equal(currentPassword, entered)) return "denied";

  const expiresAt = Date.now() + sessionSeconds * 1000;
  const payload = expiresAt + "." + randomUUID();
  (await cookies()).set(
    engineerCookie,
    payload + "." + signature(payload, currentPassword),
    {
      httpOnly: true,
      secure: process.env["NODE_ENV"] === "production",
      sameSite: "strict",
      maxAge: sessionSeconds,
      path: "/engineer",
    },
  );
  return "accepted";
}

async function claimSignIn(currentPassword: string): Promise<boolean> {
  if (
    process.env["NODE_ENV"] !== "production" &&
    process.env["VERCEL"] !== "1"
  ) {
    const now = Date.now();
    if (nextLocalAttempt > now) return false;
    nextLocalAttempt = now + 15000;
    return true;
  }

  const ip = (await headers()).get("x-vercel-forwarded-for")?.trim();
  if (process.env["VERCEL"] !== "1" || !ip || !isIP(ip))
    throw new Error("Hosted login limiter unavailable");
  const identity = isIP(ip) === 6 ? new URL(`https://[${ip}]`).hostname : ip;
  const key =
    process.env["ENGINEER_SESSION_SECRET"] ||
    process.env["SUPABASE_SECRET_KEY"] ||
    currentPassword;
  const visitor_key = createHmac("sha256", key)
    .update("engineer-login:" + identity)
    .digest("hex");
  const claimed = await deliveryRpc("claim_engineer_sign_in", { visitor_key });
  if (typeof claimed !== "boolean")
    throw new Error("Hosted login limiter unavailable");
  return claimed;
}

export async function closeEngineerSession(): Promise<void> {
  (await cookies()).set(engineerCookie, "", {
    httpOnly: true,
    secure: process.env["NODE_ENV"] === "production",
    sameSite: "strict",
    maxAge: 0,
    path: "/engineer",
  });
}

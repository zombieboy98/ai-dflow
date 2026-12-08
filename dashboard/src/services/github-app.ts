import { createSign } from "node:crypto";
import { asRecord } from "@ai-dflow/contracts/change-request";

export async function githubRequest(
  path: string,
  token: string,
  body?: object,
  send: typeof fetch = fetch,
) {
  const response = await send(new URL("https://api.github.com/" + path), {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": "2026-03-10",
    },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`);
  return response;
}

export async function requestInstallationToken(
  repository: string,
  {
    appId,
    installationId,
    privateKey,
  }: Readonly<{
    appId: string;
    installationId: string;
    privateKey: string;
  }>,
  permissions: Readonly<Record<string, "read" | "write">>,
  send: typeof fetch = fetch,
) {
  const name = repository.split("/")[1];
  if (!name || ![appId, installationId].every((value) => /^\d+$/.test(value))) {
    throw new Error("Invalid GitHub App installation configuration");
  }
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const payload =
    encode({ alg: "RS256", typ: "JWT" }) +
    "." +
    encode({ iat: now - 60, exp: now + 540, iss: appId });
  const signature = createSign("RSA-SHA256")
    .update(payload)
    .sign(privateKey, "base64url");
  const response = await githubRequest(
    `app/installations/${installationId}/access_tokens`,
    payload + "." + signature,
    { repositories: [name], permissions },
    send,
  );
  const token = asRecord(await response.json())?.["token"];
  if (typeof token !== "string" || !token)
    throw new Error("Invalid GitHub installation token response");
  return token;
}

import { setTimeout } from "node:timers/promises";
import { asRecord } from "@ai-dflow/contracts/change-request";

export function productionOrigin(value: string) {
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new Error(
      "GAME_ORIGIN must be the public HTTPS origin of the production game",
    );
  return url.origin;
}

export async function servesCommit(
  site: string,
  commit: string,
  send: typeof fetch = fetch,
) {
  const response = await send(new URL(`/release.json?commit=${commit}`, site), {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  return response.ok && asRecord(await response.json())?.["commit"] === commit;
}

export async function waitForDeployment(site: string, commit: string) {
  const deadline = Date.now() + 240_000;
  while (!(await servesCommit(site, commit).catch(() => false))) {
    if (Date.now() >= deadline)
      throw new Error(
        `Vercel production did not serve ${commit} at ${site} within four minutes`,
      );
    await setTimeout(5000);
  }
}

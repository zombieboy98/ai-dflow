import { setTimeout } from "node:timers/promises";
import { setting, sha } from "../developer/github.ts";
import { productionOrigin, servesCommit } from "./site.ts";

const site = productionOrigin(setting("GAME_ORIGIN"));
const commit = sha(setting("RELEASE_MERGE_SHA"));
const deadline = Date.now() + 240_000;
while (!(await servesCommit(site, commit).catch(() => false))) {
  if (Date.now() >= deadline)
    throw new Error("Production has not served the expected merged commit");
  await setTimeout(5000);
}

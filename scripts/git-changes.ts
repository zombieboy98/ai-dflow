import { execFileSync } from "node:child_process";

function resolveCommit(ref: string, cwd?: string): string {
  return execFileSync(
    "git",
    ["rev-parse", "--verify", "--end-of-options", ref + "^{commit}"],
    {
      encoding: "utf8",
      cwd,
    },
  ).trim();
}

export function readChanges(base: string, head: string, cwd?: string) {
  const headCommit = resolveCommit(head, cwd);
  const mergeBase = execFileSync(
    "git",
    ["merge-base", resolveCommit(base, cwd), headCommit],
    {
      encoding: "utf8",
      cwd,
    },
  ).trim();

  const entries = execFileSync(
    "git",
    ["diff", "--raw", "-z", "--no-renames", mergeBase, headCommit, "--"],
    { encoding: "utf8", cwd },
  ).split("\0");

  const changes = [];
  for (let index = 0; index < entries.length - 1; index += 2) {
    const [oldMode, newMode] = entries[index]?.slice(1).split(" ") ?? [];
    const path = entries[index + 1];
    if (!oldMode || !newMode || !path) {
      throw new Error("Unable to parse Git diff entry");
    }
    changes.push({ oldMode, newMode, path });
  }

  return changes;
}

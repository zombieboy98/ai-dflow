export function changedLines(diff: string): Set<number> {
  const lines = new Set<number>();
  let line = 0;
  for (const entry of diff.split("\n")) {
    const start = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(entry)?.[1];
    if (start) {
      line = Number(start);
    } else if (line > 0 && entry.startsWith("+")) {
      lines.add(line++);
    } else if (line > 0 && entry.startsWith(" ")) {
      line++;
    }
  }
  return lines;
}

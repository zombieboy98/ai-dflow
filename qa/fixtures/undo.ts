import type { AgentTask } from "@ai-dflow/contracts/agents";

export const undoTask: AgentTask = {
  version: 1,
  repository: "local/pocket-courier",
  issue: 1,
  kind: "scoped-game-change",
  proposal:
    "Add a keyboard and touch action to undo the last Pocket Courier move.",
  title: "Add one-step undo",
  criteria: [
    "Undo restores the courier position, move count, and parcel state before the last move.",
    "Keyboard and touch players can undo once per move.",
    "Resetting or changing levels clears the previous move.",
  ],
};

export const undoReproduction =
  "Level 1: down, down, right to collect the parcel. Undo the pickup. Expect the parcel back on its original tile with ten moves left.";

export const parcelFailure =
  "Undo must restore the parcel to its original tile";
export const gameEntry = "game/src/main.ts";

function replaceOnce(
  source: string,
  marker: string,
  replacement: string,
): string {
  const index = source.indexOf(marker);
  if (index < 0 || index !== source.lastIndexOf(marker)) {
    throw new Error(
      `Undo fixture could not locate a unique game entry marker: ${marker}`,
    );
  }
  return source.replace(marker, replacement);
}

export function firstUndoCandidate(source: string): string {
  const withHistory = replaceOnce(
    source,
    "let state = startLevel(levels[0]);",
    "let state = startLevel(levels[0]);\n  let previous: typeof state | null = null;",
  );
  const withButton = replaceOnce(
    withHistory,
    "actions.append(reset, theme);",
    `const undo = document.createElement("button");
  undo.type = "button";
  undo.textContent = "Undo";
  undo.addEventListener("click", undoMove);
  actions.append(reset, undo, theme);`,
  );
  const withKeyboard = replaceOnce(
    withButton,
    "const direction =",
    `if (event.key.toLowerCase() === "z") {
      event.preventDefault();
      undoMove();
      return;
    }

    const direction =`,
  );
  const withReset = replaceOnce(
    withKeyboard,
    "state = startLevel(state.level);",
    "previous = null;\n    state = startLevel(state.level);",
  );
  const withLevelChange = replaceOnce(
    withReset,
    "state = startLevel(level);",
    "previous = null;\n    state = startLevel(level);",
  );
  const withSnapshot = replaceOnce(
    withLevelChange,
    "state = next;",
    "previous = state;\n    state = next;",
  );
  return replaceOnce(
    withSnapshot,
    "function render() {",
    `function undoMove() {
    if (!previous || state.parcel === "delivered") {
      return;
    }
    state = { ...previous, parcel: state.parcel };
    previous = null;
    render();
  }

  function render() {
    undo.disabled = previous === null || state.parcel === "delivered";`,
  );
}

export function repairUndoCandidate(source: string): string {
  return replaceOnce(
    source,
    "state = { ...previous, parcel: state.parcel };",
    "state = previous;",
  );
}

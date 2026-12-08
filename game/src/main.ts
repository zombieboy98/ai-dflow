import {
  decodeSave,
  defaultSave,
  parseDashboardMessage,
  SAVE_KEY,
  type GameMessage,
  type Save,
} from "@ai-dflow/contracts/save";
import {
  move,
  startLevel,
  tileAt,
  type Direction,
  type Level,
} from "./engine.ts";
import { levels } from "./levels.ts";
import "./style.css";

const root = document.querySelector<HTMLElement>("#game");

if (!root) {
  throw new Error("Game container is missing");
}

const parentOrigin =
  window.parent !== window && document.referrer
    ? new URL(document.referrer).origin
    : null;

function send(message: GameMessage) {
  if (parentOrigin) {
    window.parent.postMessage(message, parentOrigin);
  }
}

async function loadSave(): Promise<Save> {
  if (window.parent === window) {
    try {
      return decodeSave(window.localStorage.getItem(SAVE_KEY)) ?? defaultSave;
    } catch {
      return defaultSave;
    }
  }

  if (!parentOrigin) {
    return defaultSave;
  }

  return new Promise((resolve) => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      controller.abort();
      resolve(defaultSave);
    }, 1200);

    window.addEventListener(
      "message",
      (event) => {
        if (event.source !== window.parent || event.origin !== parentOrigin) {
          return;
        }

        const data: unknown = event.data;
        const message = parseDashboardMessage(data);
        if (message) {
          window.clearTimeout(timeout);
          controller.abort();
          resolve(
            message.type === "courier:save-ready" ? message.save : defaultSave,
          );
        }
      },
      { signal: controller.signal },
    );

    send({ type: "courier:load-save" });
  });
}

function persist(save: Save) {
  if (window.parent !== window) {
    send({ type: "courier:write-save", save });
    return;
  }

  try {
    window.localStorage.setItem(SAVE_KEY, JSON.stringify(save));
  } catch {
    return;
  }
}

const keyboard = new Map<string, Direction>([
  ["ArrowUp", "up"],
  ["ArrowDown", "down"],
  ["ArrowLeft", "left"],
  ["ArrowRight", "right"],
  ["w", "up"],
  ["s", "down"],
  ["a", "left"],
  ["d", "right"],
]);

const controls = [
  ["up", "↑"],
  ["left", "←"],
  ["down", "↓"],
  ["right", "→"],
] as const;

const initialSave = await loadSave();
mount(root, initialSave);

function mount(container: HTMLElement, initial: Save) {
  let save = initial;
  let state = startLevel(levels[0]);

  const heading = document.createElement("h1");
  heading.textContent = "Pocket Courier";

  const instructions = document.createElement("p");
  instructions.textContent =
    "Pick up the parcel and reach the drop-off before you run out of moves.";
  const header = document.createElement("header");
  header.append(heading, instructions);

  const levelPicker = document.createElement("div");
  levelPicker.className = "levels";
  levelPicker.setAttribute("aria-label", "Levels");

  const board = document.createElement("div");
  board.className = "board";
  board.setAttribute("aria-label", "Puzzle grid");
  board.tabIndex = 0;

  const status = document.createElement("p");
  status.className = "status";
  status.setAttribute("role", "status");

  const pad = document.createElement("div");
  pad.className = "pad";
  pad.setAttribute("aria-label", "Move courier");
  for (const [direction, symbol] of controls) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = direction;
    button.textContent = symbol;
    button.setAttribute("aria-label", `Move ${direction}`);
    button.addEventListener("click", () => play(direction));
    pad.append(button);
  }

  const reset = document.createElement("button");
  reset.type = "button";
  reset.textContent = "Reset";
  reset.addEventListener("click", () => {
    state = startLevel(state.level);
    render();
    board.focus();
  });

  const theme = document.createElement("button");
  theme.type = "button";
  theme.textContent = "Dark theme";
  theme.addEventListener("click", () => {
    save = { ...save, theme: save.theme === "light" ? "dark" : "light" };
    persist(save);
    render();
  });

  const actions = document.createElement("div");
  actions.className = "actions";
  actions.append(reset, theme);

  const information = document.createElement("aside");
  information.append(status, pad, actions);

  const playArea = document.createElement("div");
  playArea.className = "play-area";
  playArea.append(board, information);
  container.append(header, levelPicker, playArea);

  const levelButtons = levels.map((level) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = String(level.id);
    button.setAttribute("aria-label", `Level ${level.id} — ${level.name}`);
    button.addEventListener("click", () => selectLevel(level));
    levelPicker.append(button);
    return { level, button };
  });

  document.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }

    const direction =
      keyboard.get(event.key.toLowerCase()) ?? keyboard.get(event.key);
    if (direction) {
      event.preventDefault();
      play(direction);
    }
  });

  render();

  function selectLevel(level: Level) {
    state = startLevel(level);
    render();
    board.focus();
  }

  function play(direction: Direction) {
    const next = move(state, direction);
    if (next === state) {
      return;
    }

    state = next;
    if (state.parcel === "delivered") {
      const key = String(state.level.id);
      const best = Math.min(state.moves, save.bestMoves[key] ?? Infinity);
      save = {
        ...save,
        unlockedLevel: Math.max(
          save.unlockedLevel,
          Math.min(state.level.id + 1, levels.length),
        ),
        bestMoves: { ...save.bestMoves, [key]: best },
      };
      persist(save);
    }

    render();
  }

  function render() {
    document.documentElement.dataset["theme"] = save.theme;
    theme.setAttribute("aria-pressed", String(save.theme === "dark"));

    const tiles = document.createDocumentFragment();
    for (const [y, row] of state.level.cells.entries()) {
      for (let x = 0; x < row.length; x++) {
        const tile = tileAt(state.level, x, y);
        const element = document.createElement("span");
        element.className = "tile";
        if (tile === "#") {
          element.classList.add("wall");
        } else if (tile === "D") {
          element.classList.add("destination");
          element.textContent = "◎";
          element.setAttribute("aria-label", "Drop-off");
        } else if (tile === "P" && state.parcel === "waiting") {
          element.classList.add("parcel");
          element.textContent = "■";
          element.setAttribute("aria-label", "Parcel");
        }

        if (x === state.position.x && y === state.position.y) {
          element.classList.add("courier");
          element.textContent = state.parcel === "carrying" ? "◈" : "●";
          element.setAttribute("aria-label", "Courier");
        }
        tiles.append(element);
      }
    }

    board.replaceChildren(tiles);
    board.style.gridTemplateColumns = `repeat(${state.level.cells[0]?.length ?? 5}, 1fr)`;
    for (const { level, button } of levelButtons) {
      button.disabled = level.id > save.unlockedLevel;
      button.setAttribute("aria-pressed", String(level.id === state.level.id));
    }

    const remaining = state.level.limit - state.moves;
    const best = save.bestMoves[String(state.level.id)];
    if (state.parcel === "delivered") {
      status.textContent = `Delivered in ${state.moves} moves. Best: ${best ?? state.moves}.`;
    } else if (remaining === 0) {
      status.textContent = "Out of moves. Reset to try again.";
    } else {
      const objective =
        state.parcel === "carrying"
          ? "Head to the drop-off."
          : "Find the parcel.";
      status.textContent = `${remaining} moves left. ${objective}`;
    }
  }
}

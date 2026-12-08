export const SAVE_KEY = "pocket-courier/save";

export type Theme = "light" | "dark";

export type Save = Readonly<{
  version: 1;
  unlockedLevel: number;
  bestMoves: Readonly<Record<string, number>>;
  theme: Theme;
}>;

export const defaultSave: Save = {
  version: 1,
  unlockedLevel: 1,
  bestMoves: {},
  theme: "light",
};

export type GameMessage =
  { type: "courier:load-save" } | { type: "courier:write-save"; save: Save };

export type DashboardMessage =
  | { type: "courier:save-ready"; save: Save }
  | { type: "courier:save-unavailable" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIntegerBetween(
  value: unknown,
  min: number,
  max: number,
): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
  );
}

function isBestMoves(value: unknown): value is Save["bestMoves"] {
  return (
    isRecord(value) &&
    Object.keys(value).length <= 100 &&
    Object.entries(value).every(
      ([level, moves]) =>
        /^[1-9][0-9]?$/.test(level) && isIntegerBetween(moves, 1, 1000),
    )
  );
}

export function parseSave(value: unknown): Save | null {
  if (
    !isRecord(value) ||
    value["version"] !== 1 ||
    !isIntegerBetween(value["unlockedLevel"], 1, 100) ||
    !isBestMoves(value["bestMoves"]) ||
    (value["theme"] !== "light" && value["theme"] !== "dark")
  ) {
    return null;
  }

  return {
    version: 1,
    unlockedLevel: value["unlockedLevel"],
    bestMoves: value["bestMoves"],
    theme: value["theme"],
  };
}

export function decodeSave(value: string | null): Save | null {
  if (value === null) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(value);
    return parseSave(parsed);
  } catch {
    return null;
  }
}

export function parseGameMessage(value: unknown): GameMessage | null {
  if (!isRecord(value)) {
    return null;
  }

  if (value["type"] === "courier:load-save") {
    return { type: "courier:load-save" };
  }

  const save = parseSave(value["save"]);
  return value["type"] === "courier:write-save" && save
    ? { type: "courier:write-save", save }
    : null;
}

export function parseDashboardMessage(value: unknown): DashboardMessage | null {
  if (!isRecord(value)) {
    return null;
  }

  if (value["type"] === "courier:save-unavailable") {
    return { type: "courier:save-unavailable" };
  }

  const save = parseSave(value["save"]);
  return value["type"] === "courier:save-ready" && save
    ? { type: "courier:save-ready", save }
    : null;
}

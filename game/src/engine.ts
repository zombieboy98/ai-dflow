type Tile = "#" | "." | "S" | "P" | "D";

export type Position = Readonly<{ x: number; y: number }>;
export type Direction = "up" | "down" | "left" | "right";
export type Level = Readonly<{
  id: number;
  name: string;
  cells: readonly string[];
  limit: number;
}>;

export type GameState = Readonly<{
  level: Level;
  position: Position;
  moves: number;
  parcel: "waiting" | "carrying" | "delivered";
}>;

const directions: Record<Direction, Position> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

export function tileAt(level: Level, x: number, y: number): Tile {
  switch (level.cells[y]?.[x]) {
    case ".":
      return ".";
    case "S":
      return "S";
    case "P":
      return "P";
    case "D":
      return "D";
    default:
      return "#";
  }
}

export function startLevel(level: Level): GameState {
  const y = level.cells.findIndex((row) => row.includes("S"));
  const x = level.cells[y]?.indexOf("S") ?? -1;

  if (x < 0) {
    throw new Error("Level has no starting tile");
  }

  return { level, position: { x, y }, moves: 0, parcel: "waiting" };
}

export function move(state: GameState, direction: Direction): GameState {
  if (state.parcel === "delivered" || state.moves >= state.level.limit) {
    return state;
  }

  const delta = directions[direction];
  const position = {
    x: state.position.x + delta.x,
    y: state.position.y + delta.y,
  };
  const tile = tileAt(state.level, position.x, position.y);

  if (tile === "#") {
    return state;
  }

  let parcel = state.parcel;
  if (tile === "P" && parcel === "waiting") {
    parcel = "carrying";
  } else if (tile === "D" && parcel === "carrying") {
    return { ...state, position, moves: state.moves + 1, parcel: "delivered" };
  }

  return { ...state, position, moves: state.moves + 1, parcel };
}

import type { Level } from "./engine.ts";

export const levels = [
  {
    id: 1,
    name: "First delivery",
    cells: ["S..#.", ".#...", ".P.#.", "...D.", "....."],
    limit: 12,
  },
  {
    id: 2,
    name: "Back alley",
    cells: ["S#..D", ".#.#.", "...#.", ".#.#.", ".P..."],
    limit: 15,
  },
  {
    id: 3,
    name: "Market run",
    cells: ["S....", "###..", "D.#P.", "..##.", "....."],
    limit: 18,
  },
] as const satisfies readonly [Level, ...Level[]];

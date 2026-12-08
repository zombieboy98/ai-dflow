import assert from "node:assert/strict";
import { test } from "node:test";
import { move, startLevel, type Direction } from "../../game/src/engine.ts";
import { levels } from "../../game/src/levels.ts";

void test("wall collisions leave the state and move count intact", () => {
  const start = startLevel(levels[0]);
  assert.equal(move(start, "up"), start);
});

void test("all three levels can be solved within the limit", () => {
  const solutions: readonly (readonly Direction[])[] = [
    ["down", "down", "right", "down", "right", "right"],
    [
      "down",
      "down",
      "down",
      "down",
      "right",
      "right",
      "right",
      "right",
      "up",
      "up",
      "up",
      "up",
    ],
    [
      "right",
      "right",
      "right",
      "down",
      "down",
      "right",
      "down",
      "down",
      "left",
      "left",
      "left",
      "up",
      "left",
      "up",
    ],
  ];

  for (const level of levels) {
    const moves = solutions[level.id - 1];
    assert.ok(moves);
    const state = moves.reduce(move, startLevel(level));
    assert.equal(state.parcel, "delivered", level.name);
    assert.ok(state.moves <= level.limit, level.name);
    assert.equal(move(state, "up"), state);
  }
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { type Cell, cellCenter, Grid, loadMap } from "./grid.ts";
import {
  BLOCKED_STATES,
  KEY_LEFT,
  KEY_RIGHT,
  nextCell,
  Walker,
} from "./walker.ts";

// Seeded random (mulberry32), so a path is the same on every run.
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// 5x3 map with a 3x1 corridor: (1,1) (2,1) (3,1).
const corridor = () =>
  Grid.fromTiled({
    layers: [
      {
        name: "Blocks",
        width: 5,
        height: 3,
        data: [1, 1, 1, 1, 1, 1, 6, 6, 6, 1, 1, 1, 1, 1, 1],
        properties: { wall: 1, box: 5, empty: 6, max_players: 2 },
      },
    ],
  });

test("nextCell returns null when no neighbour is walkable", () => {
  const grid = corridor();
  grid.addBomb({ col: 1, row: 1 });
  grid.addBomb({ col: 3, row: 1 });
  assert.equal(nextCell(grid, { col: 2, row: 1 }, null, seeded(1)), null);
});

test("nextCell avoids going back when another way exists", () => {
  const grid = loadMap("default_map");
  // (6,2) is a spawn; try many random draws: never back to `previous` if
  // another walkable neighbour exists.
  const from = { col: 6, row: 2 };
  const options = [
    { col: 7, row: 2 },
    { col: 5, row: 2 },
    { col: 6, row: 1 },
    { col: 6, row: 3 },
  ].filter(c => grid.isWalkable(c));
  if (options.length < 2) {
    return;
  }
  const previous = options[0];
  const random = seeded(7);
  for (let i = 0; i < 50; i++) {
    assert.notDeepEqual(nextCell(grid, from, previous, random), previous);
  }
});

test("nextCell goes back in a dead end", () => {
  const grid = corridor();
  assert.deepEqual(
    nextCell(grid, { col: 1, row: 1 }, { col: 2, row: 1 }, seeded(3)),
    { col: 2, row: 1 },
  );
});

// Feeds `count` states with the bot standing still at the centre of `c`.
const stand = (walker: Walker, c: Cell, seq: number, count: number) => {
  const { x, y } = cellCenter(c);
  for (let i = 0; i < count; i++) {
    walker.update(x, y, seq);
  }
};

test("the first server position picks a walkable direction", () => {
  const walker = new Walker(corridor(), seeded(1));
  assert.equal(walker.keys(1), 0);
  stand(walker, { col: 1, row: 1 }, 1, 1);
  // From the corridor's west end the only way is east.
  assert.equal(walker.keys(2), KEY_RIGHT);
});

test("a direction stays while the server position moves", () => {
  const walker = new Walker(corridor(), seeded(1));
  stand(walker, { col: 1, row: 1 }, 1, 1);
  assert.equal(walker.keys(2), KEY_RIGHT);
  const { x, y } = cellCenter({ col: 1, row: 1 });
  for (let i = 1; i <= 10; i++) {
    walker.update(x + i * 5, y, 2 + i);
    assert.equal(walker.keys(3 + i), KEY_RIGHT);
  }
});

test("a blocked bot turns after BLOCKED_STATES unchanged states", () => {
  const walker = new Walker(corridor(), seeded(1));
  stand(walker, { col: 1, row: 1 }, 1, 1);
  assert.equal(walker.keys(2), KEY_RIGHT);
  // At the east wall: the position stops changing.
  stand(walker, { col: 3, row: 1 }, 2, 1);
  stand(walker, { col: 3, row: 1 }, 3, BLOCKED_STATES - 1);
  assert.equal(walker.keys(10), KEY_RIGHT, "not blocked yet");
  stand(walker, { col: 3, row: 1 }, 4, 1);
  assert.equal(walker.keys(11), KEY_LEFT, "turns back in the dead end");
});

test("states before the new direction applies do not count as blocked", () => {
  const walker = new Walker(corridor(), seeded(1));
  stand(walker, { col: 1, row: 1 }, 1, 1);
  // Seq 5 is the first input with KEY_RIGHT.
  walker.keys(5);
  // The server still reports seq 4 and the old (no-key) position.
  stand(walker, { col: 1, row: 1 }, 4, BLOCKED_STATES + 2);
  assert.equal(walker.keys(6), KEY_RIGHT);
});

test("a bot with no walkable neighbour sends no keys", () => {
  const grid = corridor();
  grid.addBomb({ col: 1, row: 1 });
  grid.addBomb({ col: 3, row: 1 });
  const walker = new Walker(grid, seeded(1));
  stand(walker, { col: 2, row: 1 }, 1, BLOCKED_STATES + 1);
  assert.equal(walker.keys(2), 0);
});

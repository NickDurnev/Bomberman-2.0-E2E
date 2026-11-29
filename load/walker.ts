import { type Cell, type Grid, TILE } from "./grid.ts";

// Input key bits (Bomberman-2.0-Backend src/constants.ts). Bots never set
// KEY_BOMB.
export const KEY_UP = 1;
export const KEY_DOWN = 2;
export const KEY_LEFT = 4;
export const KEY_RIGHT = 8;

// Unchanged server positions, with the current keys applied, that mean the
// bot is blocked (about 100 ms at 30 Hz).
export const BLOCKED_STATES = 3;

const NEIGHBOURS = [
  { col: 1, row: 0 },
  { col: -1, row: 0 },
  { col: 0, row: -1 },
  { col: 0, row: 1 },
];

const same = (a: Cell | null, b: Cell | null) =>
  a !== null && b !== null && a.col === b.col && a.row === b.row;

// A random walkable 4-neighbour. Goes back to `previous` only in a dead end.
export function nextCell(
  grid: Grid,
  from: Cell,
  previous: Cell | null,
  random: () => number,
): Cell | null {
  const options = NEIGHBOURS.map(d => ({
    col: from.col + d.col,
    row: from.row + d.row,
  })).filter(c => grid.isWalkable(c));
  if (options.length === 0) {
    return null;
  }
  const forward = options.filter(c => !same(c, previous));
  const pool = forward.length > 0 ? forward : options;
  return pool[Math.floor(random() * pool.length)];
}

const keyTo = (from: Cell, to: Cell): number => {
  if (to.col > from.col) {
    return KEY_RIGHT;
  }
  if (to.col < from.col) {
    return KEY_LEFT;
  }
  return to.row > from.row ? KEY_DOWN : KEY_UP;
};

// The cell behind a bot that moved with `key` into `c`.
const behind = (c: Cell, key: number): Cell | null => {
  switch (key) {
    case KEY_RIGHT:
      return { col: c.col - 1, row: c.row };
    case KEY_LEFT:
      return { col: c.col + 1, row: c.row };
    case KEY_DOWN:
      return { col: c.col, row: c.row - 1 };
    case KEY_UP:
      return { col: c.col, row: c.row + 1 };
    default:
      return null;
  }
};

// Random walk on server positions. The bot holds one arrow key until the
// server reports it blocked, then picks a random walkable neighbour of its
// cell, and goes back only in a dead end.
export class Walker {
  private readonly grid: Grid;
  private readonly random: () => number;
  private key = 0;
  private changed = false;
  // The first input seq sent with the current key.
  private keySeq = 0;
  private last: { x: number; y: number } | null = null;
  private still = 0;

  constructor(grid: Grid, random: () => number = Math.random) {
    this.grid = grid;
    this.random = random;
  }

  // The keys for the input with `seq`. Call once per input, in seq order.
  keys(seq: number): number {
    if (this.changed) {
      this.changed = false;
      this.keySeq = seq;
    }
    return this.key;
  }

  // The bot's own entry of a `state` event.
  update(x: number, y: number, seq: number): void {
    const moved = !this.last || this.last.x !== x || this.last.y !== y;
    this.last = { x, y };
    // The server has not applied the current key yet.
    if (this.changed || seq < this.keySeq) {
      return;
    }
    this.still = moved ? 0 : this.still + 1;
    if (this.key !== 0 && this.still < BLOCKED_STATES) {
      return;
    }
    const cell = { col: Math.floor(x / TILE), row: Math.floor(y / TILE) };
    const next = nextCell(this.grid, cell, behind(cell, this.key), this.random);
    this.key = next ? keyTo(cell, next) : 0;
    this.changed = true;
    this.still = 0;
  }
}

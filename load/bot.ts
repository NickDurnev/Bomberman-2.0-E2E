import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { io, type Socket } from "socket.io-client";
import type { Grid } from "./grid.ts";
import type { Recorder } from "./recorder.ts";
import { TICK_MS } from "./verdict.ts";
import { Walker } from "./walker.ts";

// Bomberman-2.0-Backend src/constants.ts: the server rejects other versions.
const PROTOCOL_VERSION = 2;
const ACK_TIMEOUT_MS = 5000;
const ECHO_GRACE_MS = 1000;

type PlayerData = { id: string; idx: number };
export type GameData = {
  id: string;
  players: PlayerData[] | Record<string, PlayerData>;
};
// One `state` entry: [idx, x, y, seq].
type StateData = { t: number; p: Array<[number, number, number, number]> };

const players = (g: GameData) => Object.values(g.players);

export type BotOptions = {
  url: string;
  index: number;
  grid: Grid;
  recorder: Recorder;
  random?: () => number;
};

// One mocked player. Identity goes in the handshake `auth` with no `email`,
// so the server writes no User document.
export class Bot {
  readonly id = randomUUID();
  readonly name: string;
  private readonly socket: Socket;
  private readonly grid: Grid;
  private readonly recorder: Recorder;
  private readonly random: () => number;
  private launched: GameData | null = null;
  private closing = false;

  constructor(opts: BotOptions) {
    this.name = `Bot ${opts.index}`;
    this.grid = opts.grid;
    this.recorder = opts.recorder;
    this.random = opts.random ?? Math.random;
    this.socket = io(opts.url, {
      autoConnect: false,
      reconnection: false,
      transports: ["websocket"],
      auth: {
        socketId: this.id,
        name: this.name,
        picture: "",
        protocol: PROTOCOL_VERSION,
      },
    });
    this.socket.on("disconnect", reason => {
      if (!this.closing) {
        console.warn(`${this.name}: unexpected disconnect (${reason})`);
        this.recorder.disconnect();
      }
    });
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socket.once("connect", () => resolve());
      this.socket.once("connect_error", reject);
      this.socket.connect();
    });
  }

  ack<T>(event: string, ...args: unknown[]): Promise<T> {
    return this.socket.timeout(ACK_TIMEOUT_MS).emitWithAck(event, ...args);
  }

  // Resolves with the first `event` payload, or rejects after `timeoutMs`.
  once<T>(event: string, timeoutMs: number): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.socket.off(event, handler);
        reject(new Error(`${this.name}: no "${event}" in ${timeoutMs} ms`));
      }, timeoutMs);
      const handler = (data: T) => {
        clearTimeout(timer);
        resolve(data);
      };
      this.socket.once(event, handler);
    });
  }

  async createGame(gameName: string, mapName: string): Promise<string> {
    const { game_id } = await this.ack<{ game_id: string }>("create game", {
      mapName,
      isPortalsEnabled: true,
      isDelaySpoilEnabled: true,
      gameName,
    });
    return game_id;
  }

  enter(gameId: string): void {
    this.socket.emit("enter pending game", gameId);
  }

  // Calls `cb` with the player count on every `update game`. Returns `off`.
  onUpdateGame(cb: (playerIds: string[]) => void): () => void {
    const handler = (data: { current_game: GameData }) =>
      cb(players(data.current_game).map(p => p.id));
    this.socket.on("update game", handler);
    return () => this.socket.off("update game", handler);
  }

  startTimer(gameId: string): void {
    this.socket.emit("start timer", gameId);
  }

  startGame(gameId: string): void {
    this.socket.emit("start game", gameId);
  }

  async waitLaunch(timeoutMs = 15000): Promise<GameData> {
    this.launched = await this.once<GameData>("launch game", timeoutMs);
    return this.launched;
  }

  waitEndGame(timeoutMs = 10000): Promise<{ new_game_id: string }> {
    return this.once("end game", timeoutMs);
  }

  leavePending(): void {
    this.socket.emit("leave pending game");
  }

  disconnect(): void {
    this.closing = true;
    this.socket.disconnect();
  }

  // Plays like a real client for `durationMs`: one movement `input` per
  // server tick, steered by the bot's own position in `state`. Bots never
  // bomb: a bombing bot dies, ends the match early and writes stats.
  async play(
    gameId: string,
    durationMs: number,
    abort?: AbortSignal,
  ): Promise<void> {
    const me =
      this.launched && players(this.launched).find(p => p.id === this.id);
    if (!me) {
      throw new Error(`${this.name}: not in ${gameId}`);
    }
    const walker = new Walker(this.grid, this.random);
    const onState = (d: StateData) => {
      const now = performance.now();
      const entry = d.p.find(e => e[0] === me.idx);
      this.recorder.state(entry?.[3], now);
      if (entry) {
        walker.update(entry[1], entry[2], entry[3]);
      }
    };
    this.socket.on("state", onState);

    let seq = 0;
    let due = performance.now();
    let timer: NodeJS.Timeout | undefined;
    const send = () => {
      seq++;
      const now = performance.now();
      this.recorder.sentInput(seq, now);
      this.socket.emit("input", { seq, keys: walker.keys(seq) });
      // Paced on a fixed schedule, so the rate stays at 30 Hz on average.
      // After a long stall, start again from now instead of a burst.
      due = Math.max(due + TICK_MS, now);
      timer = setTimeout(send, due - performance.now());
    };
    send();
    try {
      await new Promise<void>(resolve => {
        if (abort?.aborted) {
          resolve();
          return;
        }
        const end = setTimeout(resolve, durationMs);
        abort?.addEventListener("abort", () => {
          clearTimeout(end);
          resolve();
        });
      });
    } finally {
      clearTimeout(timer);
      // Let the states that cover the last inputs arrive.
      await new Promise(resolve => setTimeout(resolve, ECHO_GRACE_MS));
      this.socket.off("state", onState);
    }
  }
}

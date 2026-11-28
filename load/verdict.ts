import { type Summary, serverShare } from "./stats.ts";

// The server tick (30 Hz): the normal time between two `state` events.
export const TICK_MS = 1000 / 30;

export type Verdict = "green" | "amber" | "red";

export type Thresholds = {
  greenMs: number;
  amberMs: number;
  greenCpu: number;
  amberCpu: number;
  greenLoopMs: number;
  amberLoopMs: number;
  minMemMb: number;
  otherLoopMs: number;
};

export const DEFAULT_THRESHOLDS: Thresholds = {
  greenMs: 50,
  amberMs: 100,
  greenCpu: 70,
  amberCpu: 90,
  greenLoopMs: 20,
  amberLoopMs: 50,
  minMemMb: 50,
  otherLoopMs: 50,
};

// Droplet metrics for one step, from pm2 over SSH.
export type ServerMetrics = {
  cpuMean: number;
  cpuMax: number;
  memMaxMb: number;
  loopP95Max: number;
  memAvailableMinMb: number;
  otherLoopP95Max: number;
  loadAvgMax: number;
  restarted: boolean;
};

export type StepMetrics = {
  players: number;
  // input → first `state` that covers its seq.
  echo: Summary;
  // Time between two `state` events at one bot.
  gap: Summary;
  baselineMs: number;
  lostPct: number;
  disconnects: number;
  // CPU of the bot process. Not part of the verdict; the runner warns above 50 %.
  botCpuPct: number;
  server?: ServerMetrics;
};

const RANK: Record<Verdict, number> = { green: 0, amber: 1, red: 2 };

const level = (value: number, green: number, amber: number): Verdict => {
  if (value <= green) {
    return "green";
  }
  return value <= amber ? "amber" : "red";
};

const worst = (verdicts: Verdict[]): Verdict =>
  verdicts.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), "green");

export function classify(m: StepMetrics, t: Thresholds): Verdict {
  if (m.echo.count === 0 || m.gap.count === 0 || m.disconnects > 0) {
    return "red";
  }
  const verdicts: Verdict[] = [
    level(serverShare(m.echo.p95, m.baselineMs), t.greenMs, t.amberMs),
    // State gap p95 minus the tick; the limits move instead, so no float
    // rounding decides a limit case.
    level(m.gap.p95, t.greenMs + TICK_MS, t.amberMs + TICK_MS),
    m.lostPct === 0 ? "green" : m.lostPct < 1 ? "amber" : "red",
  ];
  const s = m.server;
  if (s) {
    if (
      s.restarted ||
      s.memAvailableMinMb < t.minMemMb ||
      s.otherLoopP95Max > t.otherLoopMs
    ) {
      return "red";
    }
    verdicts.push(level(s.cpuMax, t.greenCpu, t.amberCpu));
    verdicts.push(level(s.loopP95Max, t.greenLoopMs, t.amberLoopMs));
  }
  return worst(verdicts);
}

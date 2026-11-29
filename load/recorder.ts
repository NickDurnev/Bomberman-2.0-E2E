export type RecorderResult = {
  echo: number[];
  gap: number[];
  inputsSent: number;
  inputsEchoed: number;
  disconnects: number;
};

// Collects one bot's timings. Times are performance.now()-style milliseconds.
export class Recorder {
  // Inputs without a covering state yet, in seq order.
  private readonly pending: Array<{ seq: number; at: number }> = [];
  private readonly echo: number[] = [];
  private readonly gap: number[] = [];
  private lastStateAt: number | undefined;
  private inputsSent = 0;
  private inputsEchoed = 0;
  private disconnects = 0;

  sentInput(seq: number, at: number): void {
    this.pending.push({ seq, at });
    this.inputsSent++;
  }

  // One `state` event. `seq` is the last input seq the server applied for
  // this bot, or undefined when the snapshot has no entry for it. A state
  // covers every input up to its seq: the server consumes them in order.
  state(seq: number | undefined, at: number): void {
    if (this.lastStateAt !== undefined) {
      this.gap.push(at - this.lastStateAt);
    }
    this.lastStateAt = at;
    if (seq === undefined) {
      return;
    }
    while (this.pending.length > 0 && this.pending[0].seq <= seq) {
      const input = this.pending.shift() as { seq: number; at: number };
      this.echo.push(at - input.at);
      this.inputsEchoed++;
    }
  }

  disconnect(): void {
    this.disconnects++;
  }

  result(): RecorderResult {
    return {
      echo: [...this.echo],
      gap: [...this.gap],
      inputsSent: this.inputsSent,
      inputsEchoed: this.inputsEchoed,
      disconnects: this.disconnects,
    };
  }
}

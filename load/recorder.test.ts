import assert from "node:assert/strict";
import { test } from "node:test";
import { Recorder } from "./recorder.ts";
import { percentile } from "./stats.ts";

test("echo pairs input seq with the first covering state", () => {
  const r = new Recorder();
  r.sentInput(1, 1000);
  r.sentInput(2, 1033);
  r.sentInput(3, 1067);
  // The server has applied seq 1 only.
  r.state(1, 1040);
  // A state that skips seq 2 covers it too: the server applied both.
  r.state(3, 1100);
  const result = r.result();
  assert.deepEqual(result.echo, [40, 67, 33]);
  assert.equal(result.inputsSent, 3);
  assert.equal(result.inputsEchoed, 3);
});

test("a state with an older seq echoes nothing", () => {
  const r = new Recorder();
  r.sentInput(5, 0);
  r.state(4, 10);
  assert.deepEqual(r.result().echo, []);
  r.state(5, 20);
  assert.deepEqual(r.result().echo, [20]);
});

test("an input with no covering state counts as lost", () => {
  const r = new Recorder();
  r.sentInput(1, 0);
  r.sentInput(2, 33);
  r.state(1, 30);
  const result = r.result();
  assert.equal(result.inputsSent - result.inputsEchoed, 1);
  assert.deepEqual(result.echo, [30]);
});

test("a state without an entry for the bot echoes nothing", () => {
  const r = new Recorder();
  r.sentInput(1, 0);
  r.state(undefined, 30);
  assert.deepEqual(r.result().echo, []);
  assert.equal(r.result().inputsEchoed, 0);
});

test("state gap p95", () => {
  const r = new Recorder();
  // 20 states: 19 gaps of 33 ms and one of 80 ms at the end.
  let at = 0;
  for (let i = 0; i < 19; i++) {
    r.state(i + 1, at);
    at += 33;
  }
  r.state(20, at + 47);
  const { gap } = r.result();
  assert.equal(gap.length, 19);
  assert.deepEqual(gap.slice(0, 18), Array(18).fill(33));
  assert.equal(gap[18], 80);
  assert.equal(percentile(gap, 95), 80);
});

test("state gap counts states without an entry for the bot", () => {
  const r = new Recorder();
  r.state(undefined, 0);
  r.state(undefined, 34);
  assert.deepEqual(r.result().gap, [34]);
});

test("disconnects are counted", () => {
  const r = new Recorder();
  r.disconnect();
  r.disconnect();
  assert.equal(r.result().disconnects, 2);
});

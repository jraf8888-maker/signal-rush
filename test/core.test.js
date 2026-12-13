import { test } from "node:test";
import assert from "node:assert/strict";
import {
  makeChart, newPlayer, press, update, applyCard, draftOptions,
  multiplier, accuracy, addScore, qualifies, rank, LANES,
} from "../src/core.js";

const note = (t, lane, decoy = false) => ({ t, lane, decoy });

test("chart is deterministic, sorted and inside the round", () => {
  const a = makeChart(42), b = makeChart(42), c = makeChart(43);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  for (let i = 1; i < a.length; i++) assert.ok(a[i].t >= a[i - 1].t);
  assert.ok(a.every((n) => n.lane >= 0 && n.lane < LANES && n.t > 0 && n.t < 60));
  assert.ok(a.length > 100, "enough signals for a 60 s round");
  assert.ok(a.some((n) => n.decoy) && a.filter((n) => n.decoy).length < a.length / 5);
  assert.ok(a.filter((n) => n.t < 8).every((n) => !n.decoy), "no decoys in the warm-up");
});

test("perfect and good hits score and build combo", () => {
  const p = newPlayer([note(1, 0), note(2, 1)]);
  assert.equal(press(p, 0, 1.01).type, "perfect");
  assert.equal(press(p, 1, 2.1).type, "good");
  assert.equal(p.score, 400);
  assert.equal(p.combo, 2);
});

test("pressing the wrong lane or empty air is a whiff and breaks combo", () => {
  const p = newPlayer([note(1, 0), note(1.5, 0)]);
  press(p, 0, 1);
  assert.equal(press(p, 3, 1.5).type, "whiff");
  assert.equal(p.combo, 0);
  assert.equal(p.notes[1].done, false, "the real signal is still there");
});

test("passed signals become misses, passed decoys are dodged", () => {
  const p = newPlayer([note(1, 0), note(1.2, 2, true)]);
  p.combo = 5;
  const ev = update(p, 2);
  assert.deepEqual(ev.map((e) => e.type), ["miss", "dodged"]);
  assert.equal(p.combo, 0);
  assert.equal(p.score, 50);
  assert.equal(p.counts.miss, 1);
});

test("hitting a decoy costs points and combo but never goes below zero", () => {
  const p = newPlayer([note(1, 1, true)]);
  p.combo = 9;
  assert.equal(press(p, 1, 1).type, "decoyHit");
  assert.equal(p.score, 0);
  assert.equal(p.combo, 0);
});

test("multiplier grows every 10 combo up to x4, Overdrive doubles it", () => {
  const p = newPlayer([]);
  p.combo = 0; assert.equal(multiplier(p, 0), 1);
  p.combo = 25; assert.equal(multiplier(p, 0), 3);
  p.combo = 99; assert.equal(multiplier(p, 0), 4);
  applyCard("overdrive", p, null, 10);
  assert.equal(multiplier(p, 12), 8);
  assert.equal(multiplier(p, 18.1), 4);
});

test("Shield absorbs three misses", () => {
  const p = newPlayer([note(1, 0), note(2, 0), note(3, 0), note(4, 0)]);
  applyCard("shield", p, null, 0);
  p.combo = 7;
  update(p, 3.5);
  assert.equal(p.combo, 7);
  assert.equal(p.shield, 0);
  update(p, 5);
  assert.equal(p.combo, 0);
});

test("Focus widens the timing window", () => {
  const p = newPlayer([note(1, 0)]);
  assert.equal(press(p, 0, 1.14).type, "whiff");
  const q = newPlayer([note(1, 0)]);
  applyCard("focus", q, null, 0.5);
  assert.equal(press(q, 0, 1.14).type, "good");
});

test("Jam hits the opponent, not the picker", () => {
  const me = newPlayer([]), other = newPlayer([]);
  applyCard("jam", me, other, 20);
  assert.equal(other.jamUntil, 28);
  assert.equal(me.jamUntil, -1);
});

test("draft offers 3 cards; Jam only in duel", () => {
  for (let i = 0; i < 2; i++) {
    const solo = draftOptions(5, i, false);
    assert.equal(solo.length, 3);
    assert.ok(!solo.includes("jam"));
    assert.equal(draftOptions(5, i, true).length, 3);
  }
});

test("accuracy and rank", () => {
  const p = newPlayer([]);
  p.counts = { perfect: 3, good: 2, miss: 1, decoyHit: 0, dodged: 0 };
  assert.equal(accuracy(p), 67);
  assert.equal(rank(120000), "S");
  assert.equal(rank(100), "D");
});

test("leaderboard keeps top 10, cleans names", () => {
  let board = [];
  for (let i = 0; i < 12; i++) board = addScore(board, { name: "ab", score: i * 100, at: i }).board;
  assert.equal(board.length, 10);
  assert.equal(board[0].score, 1100);
  assert.equal(board[0].name, "AB-");
  assert.ok(!qualifies(board, 150));
  assert.ok(qualifies(board, 5000));
  const r = addScore(board, { name: "<x>!z", score: 5000 });
  assert.equal(r.place, 1);
  assert.equal(r.board[0].name, "XZ-");
});

test("a perfect bot clears a whole chart with no misses", () => {
  const chart = makeChart(7);
  const p = newPlayer(chart);
  for (const n of chart) {
    update(p, n.t);
    if (!n.decoy) press(p, n.lane, n.t);
  }
  update(p, 61);
  assert.equal(p.counts.miss, 0);
  assert.equal(p.counts.decoyHit, 0);
  assert.equal(accuracy(p), 100);
  assert.equal(p.counts.dodged, chart.filter((n) => n.decoy).length);
});

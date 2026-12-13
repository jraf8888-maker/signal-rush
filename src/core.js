// Signal Rush: pure game rules (no DOM). Shared by the game and the tests.

export const LANES = 4;
export const ROUND_SECONDS = 60;
export const DRAFT_AT = [20, 40]; // seconds of game time when a draft pick happens
export const WINDOW = { perfect: 0.05, good: 0.12 }; // seconds
export const FOCUS_BONUS = 0.04; // extra seconds added to both windows while Focus is on

export const CARDS = {
  shield: { name: "Shield", text: "Next 3 misses do not break your combo" },
  overdrive: { name: "Overdrive", text: "Double points for 8 seconds" },
  focus: { name: "Focus", text: "Wider timing window for 8 seconds" },
  jam: { name: "Jam", text: "Opponent's signals fall 35% faster for 8 seconds" },
};

// Small deterministic RNG (xorshift32) so both duel players get the same chart.
export function createRng(seed) {
  let s = seed >>> 0 || 0x9e3779b9;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

// A chart is a sorted list of signals { t, lane, decoy }.
// Density ramps up over the round; decoys appear after the first 8 seconds.
export function makeChart(seed, seconds = ROUND_SECONDS, difficulty = 1) {
  const rnd = createRng(seed);
  const notes = [];
  let t = 2.0;
  let lastLane = -1;
  while (t < seconds - 0.5) {
    const progress = t / seconds;
    const gap = Math.max(0.22, (0.62 - 0.34 * progress) / difficulty);
    let lane = Math.floor(rnd() * LANES);
    if (lane === lastLane && rnd() < 0.6) lane = (lane + 1 + Math.floor(rnd() * (LANES - 1))) % LANES;
    const decoy = t > 8 && rnd() < 0.08 + 0.08 * progress;
    notes.push({ t: round3(t), lane, decoy });
    // Occasional chord: a second signal at the same moment in another lane.
    if (!decoy && progress > 0.35 && rnd() < 0.18) {
      const other = (lane + 1 + Math.floor(rnd() * (LANES - 1))) % LANES;
      notes.push({ t: round3(t), lane: other, decoy: false });
    }
    lastLane = lane;
    t += gap * (0.75 + rnd() * 0.5);
  }
  return notes;
}

function round3(x) { return Math.round(x * 1000) / 1000; }

export function newPlayer(chart) {
  return {
    notes: chart.map((n) => ({ ...n, done: false, result: null })),
    cursor: 0, // first note that may still be pending
    score: 0,
    combo: 0,
    maxCombo: 0,
    counts: { perfect: 0, good: 0, miss: 0, decoyHit: 0, dodged: 0 },
    shield: 0,
    overdriveUntil: -1,
    focusUntil: -1,
    jamUntil: -1, // set by the opponent
    picks: [],
  };
}

export function multiplier(p, now) {
  const base = Math.min(4, 1 + Math.floor(p.combo / 10));
  return now < p.overdriveUntil ? base * 2 : base;
}

export function windows(p, now) {
  const extra = now < p.focusUntil ? FOCUS_BONUS : 0;
  return { perfect: WINDOW.perfect + extra, good: WINDOW.good + extra };
}

// Player pressed a lane at time `now`. Returns an event describing what happened.
export function press(p, lane, now) {
  const w = windows(p, now);
  let best = null;
  for (let i = p.cursor; i < p.notes.length; i++) {
    const n = p.notes[i];
    if (n.t - now > w.good) break;
    if (n.done || n.lane !== lane) continue;
    const d = Math.abs(n.t - now);
    if (d <= w.good && (!best || d < Math.abs(best.t - now))) best = n;
  }
  if (!best) {
    // Pressing on nothing breaks the combo, so mashing does not pay.
    const had = p.combo;
    breakCombo(p);
    return { type: "whiff", lane, lost: had };
  }
  best.done = true;
  if (best.decoy) {
    best.result = "decoyHit";
    p.counts.decoyHit++;
    p.score = Math.max(0, p.score - 200);
    p.combo = 0;
    return { type: "decoyHit", lane, points: -200 };
  }
  const grade = Math.abs(best.t - now) <= w.perfect ? "perfect" : "good";
  best.result = grade;
  p.counts[grade]++;
  p.combo++;
  p.maxCombo = Math.max(p.maxCombo, p.combo);
  const points = (grade === "perfect" ? 300 : 100) * multiplier(p, now);
  p.score += points;
  return { type: grade, lane, points };
}

// Advance time: signals that passed the window are resolved. Returns events.
export function update(p, now) {
  const events = [];
  const w = windows(p, now);
  while (p.cursor < p.notes.length) {
    const n = p.notes[p.cursor];
    if (n.done) { p.cursor++; continue; }
    if (now - n.t <= w.good) break;
    n.done = true;
    if (n.decoy) {
      n.result = "dodged";
      p.counts.dodged++;
      p.score += 50;
      events.push({ type: "dodged", lane: n.lane, points: 50 });
    } else {
      n.result = "miss";
      p.counts.miss++;
      if (p.shield > 0) {
        p.shield--;
        events.push({ type: "shielded", lane: n.lane });
      } else {
        breakCombo(p);
        events.push({ type: "miss", lane: n.lane });
      }
    }
    p.cursor++;
  }
  return events;
}

function breakCombo(p) {
  if (p.shield > 0 && p.combo > 0) { p.shield--; return; }
  p.combo = 0;
}

// The three cards offered at a draft. Solo rounds never offer Jam.
export function draftOptions(seed, index, duel) {
  const rnd = createRng(seed + 7919 * (index + 1));
  const pool = duel ? ["shield", "overdrive", "focus", "jam"] : ["shield", "overdrive", "focus"];
  if (pool.length === 3) return pool;
  const drop = Math.floor(rnd() * pool.length);
  return pool.filter((_, i) => i !== drop);
}

export function applyCard(card, me, opponent, now) {
  me.picks.push(card);
  if (card === "shield") me.shield += 3;
  if (card === "overdrive") me.overdriveUntil = now + 8;
  if (card === "focus") me.focusUntil = now + 8;
  if (card === "jam" && opponent) opponent.jamUntil = now + 8;
}

export function accuracy(p) {
  const c = p.counts;
  const total = c.perfect + c.good + c.miss;
  if (!total) return 0;
  return Math.round(((c.perfect + 0.5 * c.good) / total) * 100);
}

export function rank(score) {
  if (score >= 110000) return "S";
  if (score >= 75000) return "A";
  if (score >= 45000) return "B";
  if (score >= 20000) return "C";
  return "D";
}

// Leaderboard: keep top 10, newest wins ties.
export function addScore(board, entry, size = 10) {
  const clean = {
    name: String(entry.name || "???").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3).padEnd(3, "-"),
    score: Math.max(0, Math.floor(entry.score)),
    at: entry.at || Date.now(),
  };
  const next = [...board, clean].sort((a, b) => b.score - a.score || b.at - a.at).slice(0, size);
  return { board: next, place: next.indexOf(clean) + 1 };
}

export function qualifies(board, score, size = 10) {
  return board.length < size || score > board[board.length - 1].score;
}

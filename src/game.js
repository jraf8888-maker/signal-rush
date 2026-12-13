import * as C from "./core.js";

// ---------- Settings (event staff can tune with URL parameters) ----------
const params = new URLSearchParams(location.search);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ROUND = clamp(Number(params.get("seconds")) || C.ROUND_SECONDS, 20, 180);
const DIFF = clamp(Number(params.get("difficulty")) || 1, 0.6, 1.6);
const DRAFTS = C.DRAFT_AT.map((t) => (t / C.ROUND_SECONDS) * ROUND);
const TRAVEL = 1.5; // seconds a signal takes from the top to the line
const IDLE_MS = 30000; // results/leaderboard go back to the title after this
const DRAFT_MS = 6000;
const BOARD_KEY = "signal-rush-board-v1";
if (params.has("clear")) localStorage.removeItem(BOARD_KEY);

const KEYS = {
  solo: [["KeyD", "KeyF", "KeyJ", "KeyK"]],
  duel: [["KeyA", "KeyS", "KeyD", "KeyF"], ["KeyJ", "KeyK", "KeyL", "Semicolon"]],
};
const LABEL = { KeyA: "A", KeyS: "S", KeyD: "D", KeyF: "F", KeyJ: "J", KeyK: "K", KeyL: "L", Semicolon: ";" };
const COLORS = ["#4de1ff", "#ffb547"];
const NAMES = ["PLAYER 1", "PLAYER 2"];
const CARD_ICON = { shield: "🛡", overdrive: "⚡", focus: "◎", jam: "✖" };

// ---------- DOM ----------
const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const $ = (s) => document.querySelector(s);
const screens = { title: $("#title"), draft: $("#draft"), results: $("#results"), board: $("#board") };
let W = 0, H = 0, DPR = 1;
function resize() {
  DPR = Math.min(2, window.devicePixelRatio || 1);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = W * DPR; canvas.height = H * DPR;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
window.addEventListener("resize", resize);
resize();

// ---------- Audio (all synthesized, no files) ----------
const audio = (() => {
  let ac = null, master = null, muted = false, timer = null, nextBeat = 0, beat = 0, noiseBuf = null;
  const btn = $("#mute");
  function unlock() {
    if (!ac) {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      master = ac.createGain();
      master.gain.value = muted ? 0 : 0.5;
      master.connect(ac.destination);
      noiseBuf = ac.createBuffer(1, ac.sampleRate * 0.3, ac.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ac.state === "suspended") ac.resume();
  }
  function tone(freq, dur, type = "sine", vol = 0.3, at = 0, slide = 0) {
    if (!ac) return;
    const t = (at || ac.currentTime);
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq * slide), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + dur + 0.02);
  }
  function hat(at, vol = 0.06) {
    if (!ac) return;
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = noiseBuf; f.type = "highpass"; f.frequency.value = 7000;
    g.gain.setValueAtTime(vol, at); g.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
    s.connect(f); f.connect(g); g.connect(master); s.start(at); s.stop(at + 0.06);
  }
  const BASS = [55, 55, 65.4, 49];
  function schedule() {
    while (nextBeat < ac.currentTime + 0.15) {
      const step = beat % 8;
      if (step % 2 === 0) tone(140, 0.18, "sine", 0.45, nextBeat, 0.3); // kick
      hat(nextBeat + 0.125);
      if (step === 0 || step === 3 || step === 6) tone(BASS[Math.floor(beat / 8) % 4], 0.22, "sawtooth", 0.07, nextBeat);
      nextBeat += 0.25; beat++;
    }
  }
  return {
    unlock,
    startBeat() { if (!ac) return; this.stopBeat(); nextBeat = ac.currentTime + 0.05; beat = 0; timer = setInterval(schedule, 25); },
    stopBeat() { clearInterval(timer); timer = null; },
    hit(lane, perfect) { tone(440 * 2 ** (([0, 3, 7, 10][lane] + (perfect ? 12 : 0)) / 12), 0.12, "triangle", 0.22); },
    miss() { tone(120, 0.16, "sawtooth", 0.08, 0, 0.6); },
    decoy() { tone(200, 0.3, "square", 0.12, 0, 0.4); },
    whiff() { tone(90, 0.06, "square", 0.04); },
    count(final) { tone(final ? 880 : 440, 0.15, "square", 0.12); },
    draft() { tone(250, 0.45, "sine", 0.2, 0, 3); },
    pick() { tone(660, 0.1, "triangle", 0.2); tone(990, 0.12, "triangle", 0.15, ac ? ac.currentTime + 0.08 : 0); },
    end() { if (!ac) return; const t = ac.currentTime; [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.3, "triangle", 0.18, t + i * 0.1)); },
    toggle() {
      muted = !muted;
      if (master) master.gain.value = muted ? 0 : 0.5;
      btn.textContent = muted ? "Sound off (M)" : "Sound on (M)";
    },
  };
})();
$("#mute").addEventListener("click", () => audio.toggle());

// ---------- State ----------
let mode = "title"; // title | countdown | play | draft | results | board
let session = null;
let demo = null;
let countdownAt = 0;
let lastInput = performance.now();
let lastFrame = performance.now();
let lastCount = -1;

function setMode(m) {
  mode = m;
  for (const [k, el] of Object.entries(screens)) el.classList.toggle("active", k === m);
  if (m === "title") audio.stopBeat();
}

function newFx() { return { flash: [0, 0, 0, 0], press: [0, 0, 0, 0], judge: "", judgeColor: "#fff", judgeAt: -9, shake: 0, pop: [] }; }

function startSession(duel) {
  audio.unlock();
  const seed = params.has("seed") ? Number(params.get("seed")) : (Math.random() * 1e9) | 0;
  const chart = C.makeChart(seed, ROUND, DIFF);
  session = {
    duel, seed,
    players: (duel ? [0, 1] : [0]).map(() => C.newPlayer(chart)),
    fx: (duel ? [0, 1] : [0]).map(newFx),
    startReal: 0, pausedTotal: 0, nextDraft: 0, draft: null,
  };
  countdownAt = performance.now();
  lastCount = -1;
  setMode("countdown");
}

const gameTime = (real) => (real - session.startReal - session.pausedTotal) / 1000;

// ---------- Layout ----------
function fields(n) {
  const top = H * 0.13, hit = H * 0.84;
  const w = n === 1 ? Math.min(560, W * 0.9) : Math.min(520, W * 0.46);
  const gap = n === 1 ? 0 : Math.min(80, W * 0.04);
  const total = n * w + (n - 1) * gap;
  const x0 = (W - total) / 2;
  return Array.from({ length: n }, (_, i) => ({ x: x0 + i * (w + gap), w, top, hit, lw: w / C.LANES }));
}

// ---------- Events from the rules ----------
const JUDGE = {
  perfect: ["PERFECT", "#ffffff"], good: ["GOOD", "#9be7ff"], miss: ["MISS", "#ff4d6d"], whiff: ["", ""],
  decoyHit: ["DECOY!", "#ff4d6d"], dodged: ["DODGE +50", "#9dffb0"], shielded: ["SHIELD", "#ffd36b"],
};
function onEvent(i, ev, t, demoFx = null) {
  const fx = demoFx || session.fx[i];
  const live = !demoFx;
  const [txt, col] = JUDGE[ev.type];
  if (txt) { fx.judge = txt; fx.judgeColor = col; fx.judgeAt = t; }
  if (ev.type === "perfect" || ev.type === "good") {
    fx.flash[ev.lane] = 1;
    fx.pop.push({ lane: ev.lane, t, text: "+" + ev.points });
    if (live) audio.hit(ev.lane, ev.type === "perfect");
  } else if (ev.type === "decoyHit") {
    fx.shake = 1; if (live) audio.decoy();
  } else if (ev.type === "miss") {
    if (live) audio.miss();
  } else if (ev.type === "whiff") {
    if (live) audio.whiff();
  }
  if (fx.pop.length > 12) fx.pop.shift();
}

// ---------- Draft ----------
function openDraft(now) {
  const s = session;
  const idx = s.nextDraft++;
  const options = C.draftOptions(s.seed, idx, s.duel);
  s.draft = { options, picks: s.players.map(() => null), pauseStart: now, deadline: now + DRAFT_MS, resumeAt: 0 };
  audio.stopBeat(); audio.draft();
  const panels = $("#draft .draft-panels");
  panels.innerHTML = "";
  s.players.forEach((_, pi) => {
    const keys = KEYS[s.duel ? "duel" : "solo"][pi];
    const panel = document.createElement("div");
    panel.className = "draft-panel";
    panel.style.setProperty("--pc", COLORS[pi]);
    panel.innerHTML = `<h3 style="color:${COLORS[pi]}">${s.duel ? NAMES[pi] : "Pick one"}</h3>`;
    options.forEach((card, ci) => {
      const el = document.createElement("div");
      el.className = "card";
      el.dataset.p = pi; el.dataset.c = ci;
      el.innerHTML = `<span class="k"><kbd>${LABEL[keys[ci]]}</kbd></span><span class="n">${CARD_ICON[card]} ${C.CARDS[card].name}</span><span class="t">${C.CARDS[card].text}</span>`;
      el.addEventListener("pointerdown", (e) => { e.stopPropagation(); pick(pi, ci); });
      panel.appendChild(el);
    });
    panels.appendChild(panel);
  });
  setMode("draft");
}

function pick(pi, ci) {
  const d = session && session.draft;
  if (!d || d.picks[pi] !== null || d.resumeAt) return;
  d.picks[pi] = ci;
  audio.pick();
  document.querySelectorAll(`#draft .card[data-p="${pi}"]`).forEach((el) => {
    const me = Number(el.dataset.c) === ci;
    el.classList.toggle("picked", me); el.classList.toggle("faded", !me);
  });
  if (d.picks.every((p) => p !== null)) closeDraft(performance.now());
}

function closeDraft(now) {
  const s = session, d = s.draft;
  d.picks = d.picks.map((p, pi) => {
    if (p !== null) return p;
    const auto = Math.floor(Math.random() * d.options.length);
    document.querySelectorAll(`#draft .card[data-p="${pi}"]`).forEach((el) => {
      const me = Number(el.dataset.c) === auto;
      el.classList.toggle("picked", me); el.classList.toggle("faded", !me);
    });
    return auto;
  });
  d.resumeAt = now + 800;
}

function resumeFromDraft(now) {
  const s = session, d = s.draft;
  s.pausedTotal += now - d.pauseStart;
  const t = gameTime(now);
  d.picks.forEach((ci, pi) => C.applyCard(d.options[ci], s.players[pi], s.players[1 - pi], t));
  s.draft = null;
  setMode("play");
  audio.startBeat();
}

// ---------- End of round ----------
function loadBoard() {
  try { return JSON.parse(localStorage.getItem(BOARD_KEY)) || []; } catch { return []; }
}
function saveBoard(b) { try { localStorage.setItem(BOARD_KEY, JSON.stringify(b)); } catch { /* storage full or blocked */ } }

function statBlock(p, pi, opts = {}) {
  const color = COLORS[pi];
  return `<div class="result ${opts.win ? "win" : ""}" style="--pc:${color}">
    ${opts.who ? `<div class="who">${opts.who}</div>` : ""}
    <div class="score">${p.score.toLocaleString("en-US")}</div>
    <div class="rank">Rank ${C.rank((p.score * C.ROUND_SECONDS) / ROUND)}</div>
    <dl>
      <dt>Accuracy</dt><dd>${C.accuracy(p)}%</dd>
      <dt>Max combo</dt><dd>${p.maxCombo}</dd>
      <dt>Perfect / Good / Miss</dt><dd>${p.counts.perfect} / ${p.counts.good} / ${p.counts.miss}</dd>
      <dt>Decoys dodged / hit</dt><dd>${p.counts.dodged} / ${p.counts.decoyHit}</dd>
      <dt>Draft</dt><dd>${p.picks.map((c) => C.CARDS[c].name).join(", ") || "—"}</dd>
    </dl></div>`;
}

function endSession() {
  const s = session;
  audio.stopBeat(); audio.end();
  const el = screens.results;
  if (s.duel) {
    const [a, b] = s.players;
    const w = a.score === b.score ? -1 : a.score > b.score ? 0 : 1;
    el.innerHTML = `<div class="banner" style="color:${w < 0 ? "#fff" : COLORS[w]}">${w < 0 ? "DRAW!" : NAMES[w] + " WINS"}</div>
      <div class="result-cols">${statBlock(a, 0, { who: NAMES[0], win: w === 0 })}${statBlock(b, 1, { who: NAMES[1], win: w === 1 })}</div>
      <p class="hint">Press <kbd>Enter</kbd> or tap for a rematch menu</p>`;
  } else {
    const p = s.players[0];
    const board = loadBoard();
    const qual = p.score > 0 && C.qualifies(board, p.score);
    el.innerHTML = `<div class="banner">Round complete</div>${statBlock(p, 0)}
      ${qual ? `<form class="entry"><span>New top-10 score! Your initials:</span><input name="n" maxlength="3" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Initials"><button type="submit">Save</button></form>`
        : `<p class="hint">Press <kbd>Enter</kbd> or tap to continue</p>`}`;
    if (qual) {
      const form = el.querySelector("form"), input = form.querySelector("input");
      setTimeout(() => input.focus(), 50);
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const r = C.addScore(loadBoard(), { name: input.value || "???", score: p.score });
        saveBoard(r.board);
        showBoard(r.place);
      });
    }
  }
  session.done = true;
  lastInput = performance.now();
  setMode("results");
}

function showBoard(highlight = 0) {
  const b = loadBoard();
  const list = screens.board.querySelector(".board-list");
  list.innerHTML = b.length
    ? b.map((e, i) => `<li class="${i + 1 === highlight ? "me" : ""}"><span class="nm">${e.name}</span><span class="sc">${e.score.toLocaleString("en-US")}</span></li>`).join("")
    : `<li class="empty">No scores yet. Be the first!</li>`;
  lastInput = performance.now();
  setMode("board");
}

function toTitle() {
  session = null;
  setMode("title");
}

// ---------- Input ----------
function laneFromKey(code) {
  if (!session) return null;
  const sets = KEYS[session.duel ? "duel" : "solo"];
  for (let pi = 0; pi < sets.length; pi++) {
    const lane = sets[pi].indexOf(code);
    if (lane >= 0) return { pi, lane };
  }
  return null;
}

function hitLane(pi, lane, real) {
  const s = session;
  const t = gameTime(real);
  const ev = C.press(s.players[pi], lane, t);
  s.fx[pi].press[lane] = 1;
  onEvent(pi, ev, t);
}

window.addEventListener("keydown", (e) => {
  lastInput = performance.now();
  if (e.target instanceof HTMLInputElement) return;
  if (e.repeat) return;
  if (e.code === "KeyM") { audio.toggle(); return; }
  if (e.code === "Escape") { audio.stopBeat(); toTitle(); return; }
  if (mode === "title") {
    if (e.code === "Digit1" || e.code === "Numpad1") startSession(false);
    else if (e.code === "Digit2" || e.code === "Numpad2") startSession(true);
    else if (e.code === "KeyB") showBoard();
    return;
  }
  if (mode === "play") {
    const m = laneFromKey(e.code);
    if (m) { e.preventDefault(); hitLane(m.pi, m.lane, e.timeStamp || performance.now()); }
    return;
  }
  if (mode === "draft") {
    const m = laneFromKey(e.code);
    if (m && m.lane < 3) pick(m.pi, m.lane);
    return;
  }
  if ((mode === "results" || mode === "board") && (e.code === "Enter" || e.code === "Space")) {
    e.preventDefault();
    if (mode === "results" && !session?.duel) showBoard(); else toTitle();
  }
});

canvas.addEventListener("pointerdown", (e) => {
  lastInput = performance.now();
  if (mode !== "play") return;
  const fs = fields(session.players.length);
  fs.forEach((f, pi) => {
    if (e.clientX >= f.x && e.clientX < f.x + f.w) {
      hitLane(pi, clamp(Math.floor((e.clientX - f.x) / f.lw), 0, C.LANES - 1), e.timeStamp || performance.now());
    }
  });
});

document.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", () => {
  const a = b.dataset.act;
  if (a === "solo") startSession(false);
  if (a === "duel") startSession(true);
  if (a === "board") showBoard();
}));
screens.board.addEventListener("pointerdown", () => toTitle());
screens.results.addEventListener("pointerdown", (e) => {
  if (e.target.closest("form")) return;
  if (!session?.duel) showBoard(); else toTitle();
});

// ---------- Demo bot for the attract screen ----------
function newDemo() {
  const chart = C.makeChart((Math.random() * 1e9) | 0, ROUND, DIFF);
  return { p: C.newPlayer(chart), fx: newFx(), start: performance.now(), i: 0 };
}
function runDemo(now) {
  if (!demo) demo = newDemo();
  const t = (now - demo.start) / 1000;
  const p = demo.p;
  while (demo.i < p.notes.length && p.notes[demo.i].t <= t) {
    const n = p.notes[demo.i++];
    if (!n.decoy && Math.random() < 0.93) { onEvent(0, C.press(p, n.lane, n.t + (Math.random() - 0.5) * 0.06), t, demo.fx); demo.fx.press[n.lane] = 1; }
  }
  C.update(p, t).forEach((ev) => onEvent(0, ev, t, demo.fx));
  if (t > ROUND + 1) demo = newDemo();
  return t;
}

// ---------- Drawing ----------
const stars = Array.from({ length: 90 }, () => ({ x: Math.random(), y: Math.random(), s: Math.random() * 1.6 + 0.3, v: Math.random() * 0.02 + 0.005 }));
function drawBackground(now) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#050817"); g.addColorStop(0.6, "#0b1336"); g.addColorStop(1, "#1a1048");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "rgba(220,235,255,0.7)";
  for (const s of stars) {
    const y = ((s.y + (now / 1000) * s.v) % 1) * H;
    ctx.globalAlpha = 0.3 + 0.5 * Math.abs(Math.sin(now / 900 + s.x * 20));
    ctx.fillRect(s.x * W, y, s.s, s.s);
  }
  ctx.globalAlpha = 1;
  // Distant skyline
  ctx.fillStyle = "rgba(40, 60, 130, 0.35)";
  for (let i = 0; i < 26; i++) {
    const bw = W / 26, bh = (0.05 + 0.12 * Math.abs(Math.sin(i * 12.9898))) * H;
    ctx.fillRect(i * bw, H - bh, bw - 2, bh);
  }
}

function diamond(x, y, r) {
  ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath();
}
function hexagon(x, y, r) {
  ctx.beginPath();
  for (let k = 0; k < 6; k++) { const a = Math.PI / 3 * k; ctx[k ? "lineTo" : "moveTo"](x + r * Math.cos(a), y + r * Math.sin(a)); }
  ctx.closePath();
}

function drawField(f, p, fx, t, color, keys, dt, opts = {}) {
  const shake = fx.shake > 0 ? (Math.random() - 0.5) * 10 * fx.shake : 0;
  fx.shake = Math.max(0, fx.shake - dt * 3);
  ctx.save();
  ctx.translate(shake, 0);
  // Lanes
  const jammed = t < p.jamUntil;
  ctx.fillStyle = jammed ? "rgba(90, 20, 40, 0.45)" : "rgba(10, 18, 45, 0.55)";
  ctx.fillRect(f.x, f.top, f.w, H - f.top);
  for (let l = 0; l < C.LANES; l++) {
    const lx = f.x + l * f.lw;
    if (fx.press[l] > 0) {
      const g = ctx.createLinearGradient(0, f.hit, 0, f.top);
      g.addColorStop(0, hexA(color, 0.35 * fx.press[l])); g.addColorStop(1, hexA(color, 0));
      ctx.fillStyle = g; ctx.fillRect(lx, f.top, f.lw, f.hit - f.top);
      fx.press[l] = Math.max(0, fx.press[l] - dt * 6);
    }
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.beginPath(); ctx.moveTo(lx, f.top); ctx.lineTo(lx, H); ctx.stroke();
  }
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.beginPath(); ctx.moveTo(f.x + f.w, f.top); ctx.lineTo(f.x + f.w, H); ctx.stroke();

  // Hit line and key caps
  ctx.fillStyle = color; ctx.globalAlpha = 0.9;
  ctx.fillRect(f.x, f.hit - 2, f.w, 4);
  ctx.globalAlpha = 1;
  for (let l = 0; l < C.LANES; l++) {
    const cx = f.x + (l + 0.5) * f.lw;
    if (fx.flash[l] > 0) {
      ctx.fillStyle = hexA(color, fx.flash[l]);
      diamond(cx, f.hit, f.lw * 0.32 * (1 + (1 - fx.flash[l]) * 0.8)); ctx.fill();
      fx.flash[l] = Math.max(0, fx.flash[l] - dt * 4);
    }
    ctx.strokeStyle = hexA(color, 0.6); ctx.lineWidth = 2;
    diamond(cx, f.hit, f.lw * 0.28); ctx.stroke();
    if (keys) {
      ctx.fillStyle = "rgba(234,242,255,0.75)";
      ctx.font = `700 ${Math.round(Math.min(22, f.lw * 0.25))}px ui-monospace, Menlo, monospace`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(LABEL[keys[l]], cx, f.hit + (H - f.hit) / 2);
    }
  }

  // Signals
  const travel = jammed ? TRAVEL / 1.35 : TRAVEL;
  const span = f.hit - f.top;
  for (let i = p.cursor; i < p.notes.length; i++) {
    const n = p.notes[i];
    const y = f.hit - ((n.t - t) / travel) * span;
    if (y < f.top - 30) break;
    if (n.done) continue;
    const cx = f.x + (n.lane + 0.5) * f.lw, r = f.lw * 0.26;
    const fade = clamp((y - f.top) / 60, 0, 1);
    ctx.globalAlpha = fade;
    if (n.decoy) {
      ctx.fillStyle = "#ff4d6d"; hexagon(cx, y, r); ctx.fill();
      ctx.strokeStyle = "#2a0010"; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(cx - r * 0.4, y - r * 0.4); ctx.lineTo(cx + r * 0.4, y + r * 0.4);
      ctx.moveTo(cx + r * 0.4, y - r * 0.4); ctx.lineTo(cx - r * 0.4, y + r * 0.4); ctx.stroke();
    } else {
      ctx.shadowColor = color; ctx.shadowBlur = 16;
      ctx.fillStyle = "#eaf2ff"; diamond(cx, y, r); ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = color; diamond(cx, y, r * 0.45); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Score pops
  fx.pop = fx.pop.filter((q) => t - q.t < 0.6);
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  for (const q of fx.pop) {
    const a = 1 - (t - q.t) / 0.6;
    ctx.globalAlpha = a; ctx.fillStyle = color;
    ctx.font = "700 18px system-ui, sans-serif";
    ctx.fillText(q.text, f.x + (q.lane + 0.5) * f.lw, f.hit - 40 - (1 - a) * 40);
  }
  ctx.globalAlpha = 1;

  // Judgement + combo
  const age = t - fx.judgeAt;
  if (fx.judge && age < 0.5) {
    ctx.globalAlpha = 1 - age / 0.5;
    ctx.fillStyle = fx.judgeColor;
    ctx.font = `900 ${Math.round(f.w * 0.085 * (1 + (0.5 - age) * 0.3))}px system-ui, sans-serif`;
    ctx.fillText(fx.judge, f.x + f.w / 2, f.top + span * 0.42);
    ctx.globalAlpha = 1;
  }
  if (p.combo >= 5) {
    ctx.fillStyle = "rgba(234,242,255,0.85)";
    ctx.font = `900 ${Math.round(f.w * 0.11)}px system-ui, sans-serif`;
    ctx.fillText(String(p.combo), f.x + f.w / 2, f.top + span * 0.58);
    ctx.font = "700 14px system-ui, sans-serif"; ctx.fillStyle = "rgba(234,242,255,0.5)";
    ctx.fillText("COMBO", f.x + f.w / 2, f.top + span * 0.58 + f.w * 0.075);
  }

  // HUD above the field
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left"; ctx.fillStyle = color;
  ctx.font = "800 14px system-ui, sans-serif";
  ctx.fillText(opts.name || "", f.x, f.top - 40);
  ctx.fillStyle = "#eaf2ff"; ctx.font = `900 ${Math.round(Math.min(34, f.w * 0.07))}px system-ui, sans-serif`;
  ctx.fillText(p.score.toLocaleString("en-US"), f.x, f.top - 10);
  ctx.textAlign = "right"; ctx.font = "800 18px system-ui, sans-serif";
  const m = C.multiplier(p, t);
  ctx.fillStyle = m > 1 ? color : "rgba(234,242,255,0.5)";
  ctx.fillText("x" + m, f.x + f.w, f.top - 10);
  // Active effects
  const fxs = [];
  if (p.shield > 0) fxs.push(`${CARD_ICON.shield}${p.shield}`);
  if (t < p.overdriveUntil) fxs.push(`${CARD_ICON.overdrive}${Math.ceil(p.overdriveUntil - t)}`);
  if (t < p.focusUntil) fxs.push(`${CARD_ICON.focus}${Math.ceil(p.focusUntil - t)}`);
  if (jammed) fxs.push(`JAMMED ${Math.ceil(p.jamUntil - t)}`);
  ctx.font = "700 15px system-ui, sans-serif"; ctx.fillStyle = jammed ? "#ff8aa0" : "#ffd36b";
  ctx.fillText(fxs.join("  "), f.x + f.w, f.top - 40);
  ctx.restore();
}

function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}

function drawTimer(t) {
  const left = clamp(ROUND - t, 0, ROUND);
  ctx.fillStyle = "rgba(255,255,255,0.1)"; ctx.fillRect(0, 0, W, 6);
  ctx.fillStyle = left < 10 ? "#ff4d6d" : "#eaf2ff"; ctx.fillRect(0, 0, W * (left / ROUND), 6);
  for (const d of DRAFTS) { ctx.fillStyle = "#ffb547"; ctx.fillRect(W * (1 - d / ROUND) - 2, 0, 4, 10); }
  ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
  ctx.font = "900 28px system-ui, sans-serif"; ctx.fillStyle = left < 10 ? "#ff4d6d" : "#eaf2ff";
  ctx.fillText(String(Math.ceil(left)), W / 2, 44);
}

function drawSession(now, dt) {
  const s = session;
  let t;
  if (mode === "countdown") t = (now - countdownAt) / 1000 - 3;
  else if (mode === "draft") t = gameTime(s.draft.pauseStart);
  else t = gameTime(now);
  const fs = fields(s.players.length);
  const keySets = KEYS[s.duel ? "duel" : "solo"];
  s.players.forEach((p, i) => drawField(fs[i], p, s.fx[i], t, COLORS[s.duel ? i : 0], keySets[i], dt,
    { name: s.duel ? NAMES[i] : "SOLO RUN" }));
  drawTimer(Math.max(0, t));
  if (mode === "countdown") {
    const left = Math.ceil(-t);
    if (left !== lastCount && left > 0) { lastCount = left; audio.count(false); }
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillStyle = "#eaf2ff"; ctx.font = `900 ${Math.round(Math.min(W, H) * 0.25)}px system-ui, sans-serif`;
    ctx.globalAlpha = 0.3 + 0.7 * ((-t) % 1);
    ctx.fillText(left > 0 ? String(left) : "GO", W / 2, H * 0.45);
    ctx.globalAlpha = 1;
  }
}

// ---------- Main loop ----------
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;

  if (mode === "countdown" && now - countdownAt >= 3000) {
    session.startReal = countdownAt + 3000;
    audio.count(true);
    audio.startBeat();
    setMode("play");
  }
  if (mode === "play") {
    const t = gameTime(now);
    session.players.forEach((p, i) => C.update(p, t).forEach((ev) => onEvent(i, ev, t)));
    if (session.nextDraft < DRAFTS.length && t >= DRAFTS[session.nextDraft]) openDraft(now);
    else if (t >= ROUND + 0.3) endSession();
  }
  if (mode === "draft") {
    const d = session.draft;
    if (!d.resumeAt && now >= d.deadline) closeDraft(now);
    if (d.resumeAt && now >= d.resumeAt) resumeFromDraft(now);
    const bar = $("#draft .draft-timer span");
    if (bar) bar.style.width = `${clamp((d.deadline - now) / DRAFT_MS, 0, 1) * 100}%`;
  }
  if ((mode === "results" || mode === "board") && now - lastInput > IDLE_MS
      && !(document.activeElement instanceof HTMLInputElement && document.activeElement.value)) toTitle();

  drawBackground(now);
  if (session && mode !== "title" && (mode !== "results" && mode !== "board")) drawSession(now, dt);
  else if (mode === "title" || mode === "results" || mode === "board") {
    const t = runDemo(now);
    const f = fields(1)[0];
    drawField(f, demo.p, demo.fx, t, COLORS[0], null, dt, { name: "DEMO" });
  }
}
requestAnimationFrame(frame);

// For automated checks in a browser console.
window.__signalRush = { get mode() { return mode; }, get session() { return session; }, startSession, showBoard };

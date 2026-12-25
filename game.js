/* Feeding Frenzy - a bright cartoon eat-and-grow fish game. Canvas 2D, no external assets. */
(function () {
'use strict';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

// ---------- sizing ----------
let W = 0, H = 0, DPR = 1, U = 1; // U: world unit scale (1 unit ~ 1 px at 390 tall)
let safe = { t: 0, b: 0, l: 0, r: 0 };
const safeProbe = document.createElement('div');
safeProbe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;top:0;left:0;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
document.body.appendChild(safeProbe);
function readSafe() {
  const cs = getComputedStyle(safeProbe);
  safe.t = parseFloat(cs.paddingTop) || 0; safe.r = parseFloat(cs.paddingRight) || 0;
  safe.b = parseFloat(cs.paddingBottom) || 0; safe.l = parseFloat(cs.paddingLeft) || 0;
}
function resize() {
  W = window.innerWidth; H = window.innerHeight;
  DPR = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  U = Math.max(0.6, Math.min(W, H) / 390);
  readSafe();
  buildBackground();
  layoutUI();
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 150));

// ---------- storage ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem('frenzie.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('frenzie.' + k, JSON.stringify(v)); } catch (e) {} }
};
let progress = store.get('progress', { unlocked: 1, stars: {}, best: {} });
let endlessBest = store.get('endlessBest', 0);
let muted = store.get('muted', false);

// ---------- audio ----------
const Audio_ = {
  ac: null,
  init() {
    if (this.ac) { if (this.ac.state === 'suspended') this.ac.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ac = new AC();
  },
  tone(freq, dur, type, vol, slide, delay) {
    if (muted || !this.ac) return;
    const t0 = this.ac.currentTime + (delay || 0);
    const o = this.ac.createOscillator(), g = this.ac.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(slide, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol || 0.12, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(this.ac.destination);
    o.start(t0); o.stop(t0 + dur + 0.02);
  },
  noise(dur, vol, freq) {
    if (muted || !this.ac) return;
    const t0 = this.ac.currentTime;
    const n = Math.floor(this.ac.sampleRate * dur);
    const buf = this.ac.createBuffer(1, n, this.ac.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const src = this.ac.createBufferSource(); src.buffer = buf;
    const f = this.ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq || 900;
    const g = this.ac.createGain(); g.gain.value = vol || 0.15;
    src.connect(f).connect(g).connect(this.ac.destination);
    src.start(t0);
  },
  chomp(combo) {
    const p = Math.min(combo || 0, 8) * 25;
    this.noise(0.07, 0.16, 800);
    this.tone(320 + p, 0.09, 'triangle', 0.12, 140 + p);
  },
  levelUp() { [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.22, 'sine', 0.12, 0, i * 0.09)); },
  warn() { this.tone(440, 0.18, 'triangle', 0.1, 330); this.tone(440, 0.18, 'triangle', 0.1, 330, 0.24); },
  hurt() { this.tone(300, 0.4, 'sawtooth', 0.07, 90); },
  click() { this.tone(660, 0.07, 'sine', 0.08, 880); },
  win() { [523, 659, 784, 1046, 1318].forEach((f, i) => this.tone(f, 0.3, 'triangle', 0.1, 0, i * 0.11)); }
};

// ---------- helpers ----------
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const TAU = Math.PI * 2;
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  if (amt >= 0) { r += (255 - r) * amt; g += (255 - g) * amt; b += (255 - b) * amt; }
  else { r *= 1 + amt; g *= 1 + amt; b *= 1 + amt; }
  return 'rgb(' + (r | 0) + ',' + (g | 0) + ',' + (b | 0) + ')';
}

// ---------- species ----------
// size = body length in world units. shape controls drawing.
const SPECIES = {
  plankton:  { size: 11,  shape: 'plankton', body: '#b8f26a', belly: '#e8ffb0', fin: '#8fd44a', name: 'Plankton' },
  fry:       { size: 20, shape: 'round',  body: '#ffe14d', belly: '#fff6b0', fin: '#ffb52e', name: 'Baby fish' },
  anchovy:   { size: 27, shape: 'slim',   body: '#9fd3e8', belly: '#eef8fc', fin: '#6fb0cc', stripe: '#3f7f9c', name: 'Anchovy' },
  herring:   { size: 34, shape: 'slim',   body: '#6fa8dc', belly: '#e6f1fb', fin: '#4d86bd', stripe: '#c9def2', name: 'Herring' },
  perch:     { size: 44, shape: 'oval',   body: '#f2c14e', belly: '#fbe8a8', fin: '#d99a2b', bars: '#8a5a12', name: 'Shiner perch' },
  clownfish: { size: 44, shape: 'oval',   body: '#ff8a2a', belly: '#ffc27a', fin: '#f26a10', bands: '#ffffff', name: 'Clownfish' },
  rockfish:  { size: 56, shape: 'chunky', body: '#e2603a', belly: '#f6b08c', fin: '#b8431f', spots: '#8e2f12', spiny: true, name: 'Rockfish' },
  salmon:    { size: 68, shape: 'slim',   body: '#7fa7b8', belly: '#f1d6d6', fin: '#5d8597', stripe: '#e58a9a', name: 'Salmon' },
  greenling: { size: 78, shape: 'long',   body: '#6aa35a', belly: '#cfe3a8', fin: '#4c7d3f', spots: '#e8d36a', name: 'Greenling' },
  lingcod:   { size: 93, shape: 'long',   body: '#8a7a55', belly: '#d8cba6', fin: '#665a3c', spots: '#4a3f28', bigMouth: true, name: 'Lingcod' },
  halibut:   { size: 102, shape: 'flat',   body: '#9b8458', belly: '#efe6cf', fin: '#77643f', spots: '#5e4d2e', name: 'Halibut' },
  tuna:      { size: 112, shape: 'tuna',   body: '#2f5f9e', belly: '#cfdcea', fin: '#f2c230', name: 'Tuna' },
  snapper:   { size: 85, shape: 'chunky', body: '#e8456a', belly: '#ffb3c2', fin: '#c22a4c', name: 'Snapper' },
  puffer:    { size: 51, shape: 'puffer', body: '#e9d27a', belly: '#fbf3d0', fin: '#c9ad4e', spots: '#6b5420', name: 'Pufferfish' },
  // predators
  dogfish:   { size: 98,  shape: 'shark', body: '#8d99a6', belly: '#e3e8ec', fin: '#6f7b88', predator: true, name: 'Dogfish' },
  barracuda: { size: 122, shape: 'cuda',  body: '#a9bccd', belly: '#eef3f7', fin: '#7f93a6', bars: '#5d7085', predator: true, name: 'Barracuda' },
  grouper:   { size: 137, shape: 'grouper', body: '#a8683a', belly: '#e2b98a', fin: '#7f4a24', spots: '#5a3116', predator: true, name: 'Grouper' },
  shark:     { size: 165, shape: 'shark', body: '#5f7386', belly: '#e8edf0', fin: '#46586a', predator: true, name: 'Shark' },
  bigshark:  { size: 214, shape: 'shark', body: '#4d6073', belly: '#dde4e9', fin: '#37485a', predator: true, name: 'Great shark' }
};
const PLAYER = { shape: 'oval', body: '#ff9a2e', belly: '#ffd58a', fin: '#f07a12', stripe: '#e0631a', bands: null };

// ---------- levels ----------
// Each level: pools of fish per player stage (1..3). 'predators' are charge-through bosses.
const LEVELS = [
  { name: 'Sunny Shallows',  pools: [['plankton', 'fry', 'anchovy'], ['fry', 'anchovy', 'herring', 'perch'], ['anchovy', 'herring', 'perch', 'clownfish']], predators: [], ediblePred: null },
  { name: 'Kelp Garden',     pools: [['plankton', 'fry', 'anchovy', 'herring'], ['anchovy', 'herring', 'perch', 'clownfish'], ['herring', 'perch', 'clownfish', 'rockfish']], predators: [], ediblePred: null },
  { name: 'Rocky Reef',      pools: [['fry', 'anchovy', 'herring'], ['herring', 'perch', 'clownfish', 'rockfish'], ['perch', 'rockfish', 'salmon', 'puffer']], predators: ['dogfish'], ediblePred: null },
  { name: 'Eelgrass Beds',   pools: [['fry', 'anchovy', 'herring', 'perch'], ['perch', 'clownfish', 'rockfish', 'puffer'], ['rockfish', 'salmon', 'greenling']], predators: ['dogfish', 'barracuda'], ediblePred: null },
  { name: 'Salmon Run',      pools: [['anchovy', 'herring', 'perch'], ['perch', 'rockfish', 'salmon'], ['rockfish', 'salmon', 'greenling', 'snapper']], predators: ['barracuda', 'dogfish'], ediblePred: 'dogfish' },
  { name: 'Deep Blue',       pools: [['anchovy', 'herring', 'clownfish'], ['rockfish', 'salmon', 'puffer', 'snapper'], ['salmon', 'greenling', 'snapper', 'lingcod']], predators: ['barracuda', 'grouper'], ediblePred: null },
  { name: 'Grouper Grotto',  pools: [['herring', 'perch', 'clownfish'], ['rockfish', 'salmon', 'greenling'], ['greenling', 'snapper', 'lingcod', 'halibut']], predators: ['grouper', 'barracuda', 'dogfish'], ediblePred: 'dogfish' },
  { name: 'Shark Alley',     pools: [['herring', 'perch', 'rockfish'], ['salmon', 'greenling', 'snapper'], ['greenling', 'lingcod', 'halibut', 'tuna']], predators: ['shark', 'barracuda'], ediblePred: 'dogfish' },
  { name: 'The Drop-off',    pools: [['perch', 'rockfish', 'salmon'], ['greenling', 'snapper', 'lingcod'], ['lingcod', 'halibut', 'tuna']], predators: ['shark', 'grouper', 'barracuda'], ediblePred: 'barracuda' },
  { name: 'King of the Sea', pools: [['perch', 'rockfish', 'salmon', 'puffer'], ['greenling', 'lingcod', 'halibut'], ['lingcod', 'halibut', 'tuna', 'snapper']], predators: ['shark', 'bigshark', 'grouper'], ediblePred: 'shark' }
];
const STAGE_SIZE = [38, 58, 84];        // player body length per stage
const STAGE_GOAL = [10, 14, 18];        // growth points needed per stage
const ENDLESS_SIZES = [34, 44, 56, 70, 86, 104, 124, 146, 170, 196, 224];

// ---------- state ----------
const S = {
  screen: 'title',      // title, levels, play, pause, leveldone, gameover, endlessover, win
  mode: 'level',
  level: 0,
  stage: 1,
  growth: 0,
  goal: STAGE_GOAL[0],
  score: 0,
  lives: 3,
  combo: 0,
  comboTimer: 0,
  time: 0,
  fishes: [],
  particles: [],
  floaters: [],
  bubbles: [],
  player: null,
  warnings: [],         // pending predator charges
  predTimer: 8,
  spawnTimer: 0,
  banner: null,
  shake: 0,
  flash: 0,
  camX: 0,
  endlessStage: 0,
  paused: false,
  newBest: false,
  buttons: []
};

function makePlayer() {
  return { x: W / U / 2, y: H / U / 2, vx: 0, vy: 0, size: STAGE_SIZE[0], face: 1, tilt: 0, chomp: 0, mouth: 0,
    invuln: 2, tail: 0, bubbleT: 0, alive: true, targetSize: STAGE_SIZE[0] };
}

// ---------- background ----------
let bg = null;
function buildBackground() {
  const w = Math.ceil(W * DPR), h = Math.ceil(H * DPR);
  bg = document.createElement('canvas'); bg.width = w; bg.height = h;
  const c = bg.getContext('2d');
  c.scale(DPR, DPR);
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#3fb8f0'); g.addColorStop(0.35, '#1a86d6'); g.addColorStop(0.75, '#0d5aa8'); g.addColorStop(1, '#0a4686');
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  // distant reef silhouettes
  c.fillStyle = 'rgba(8, 60, 120, 0.35)';
  c.beginPath(); c.moveTo(0, H);
  for (let x = 0; x <= W; x += 20) c.lineTo(x, H * 0.78 + Math.sin(x * 0.011) * 18 * U + Math.sin(x * 0.037) * 8 * U);
  c.lineTo(W, H); c.fill();
  // sand
  const sandTop = H - 46 * U;
  const sg = c.createLinearGradient(0, sandTop, 0, H);
  sg.addColorStop(0, '#f1d58e'); sg.addColorStop(1, '#d9b266');
  c.fillStyle = sg;
  c.beginPath(); c.moveTo(0, H);
  for (let x = 0; x <= W + 10; x += 10) c.lineTo(x, sandTop + Math.sin(x * 0.02 / U) * 5 * U + Math.sin(x * 0.007 / U + 2) * 4 * U);
  c.lineTo(W, H); c.fill();
  // sand speckles & pebbles
  for (let i = 0; i < 60; i++) {
    const x = Math.random() * W, y = sandTop + 10 * U + Math.random() * 40 * U;
    c.fillStyle = Math.random() < 0.5 ? 'rgba(180,140,70,0.35)' : 'rgba(255,240,200,0.45)';
    c.beginPath(); c.ellipse(x, y, rand(1.5, 4) * U, rand(1, 2.5) * U, 0, 0, TAU); c.fill();
  }
  // static decorations: coral, rocks, starfish, kelp bases drawn on bg (kelp sways, drawn live)
  const decos = Math.round(W / (110 * U));
  bgDeco = [];
  for (let i = 0; i < decos; i++) {
    const x = (i + 0.5) * W / decos + rand(-30, 30) * U;
    const kind = i % 4;
    bgDeco.push({ x, kind, s: rand(0.8, 1.25) });
  }
  for (const d of bgDeco) {
    if (d.kind === 0) drawCoral(c, d.x, sandTop + 6 * U, d.s, '#ff6f91', '#ff9ab3');
    else if (d.kind === 2) drawCoral(c, d.x, sandTop + 6 * U, d.s * 0.9, '#b07cf0', '#cfa8ff');
    else if (d.kind === 3) drawRock(c, d.x, sandTop + 8 * U, d.s);
  }
  // starfish
  for (let i = 0; i < 3; i++) drawStarfish(c, rand(0, W), sandTop + rand(16, 34) * U, rand(6, 9) * U);
}
let bgDeco = [];
function drawCoral(c, x, y, s, col, hi) {
  c.save(); c.translate(x, y); c.scale(s * U, s * U);
  c.strokeStyle = shade(col, -0.35); c.lineWidth = 9; c.lineCap = 'round';
  const branches = [[0, 0, 0, -34], [0, -14, -16, -30], [0, -18, 15, -36], [-16, -30, -22, -42], [15, -36, 22, -46], [0, -34, 3, -50]];
  for (const pass of [0, 1]) {
    c.strokeStyle = pass ? col : shade(col, -0.4); c.lineWidth = pass ? 6 : 9;
    c.beginPath();
    for (const b of branches) { c.moveTo(b[0], b[1]); c.lineTo(b[2], b[3]); }
    c.stroke();
  }
  c.fillStyle = hi;
  for (const b of branches) { c.beginPath(); c.arc(b[2], b[3], 3.2, 0, TAU); c.fill(); }
  c.restore();
}
function drawRock(c, x, y, s) {
  c.save(); c.translate(x, y); c.scale(s * U, s * U);
  c.fillStyle = '#5d6b7a'; c.strokeStyle = '#3b4652'; c.lineWidth = 2;
  c.beginPath(); c.moveTo(-30, 4); c.quadraticCurveTo(-28, -22, -8, -24); c.quadraticCurveTo(8, -32, 22, -16); c.quadraticCurveTo(34, -8, 30, 4); c.closePath(); c.fill(); c.stroke();
  c.fillStyle = 'rgba(255,255,255,0.15)'; c.beginPath(); c.ellipse(-6, -16, 10, 4, -0.3, 0, TAU); c.fill();
  c.restore();
}
function drawStarfish(c, x, y, r) {
  c.save(); c.translate(x, y); c.rotate(rand(0, TAU));
  c.fillStyle = '#ff8c42'; c.strokeStyle = '#b8531a'; c.lineWidth = 1.5;
  c.beginPath();
  for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5 - Math.PI / 2; const rr = i % 2 ? r * 0.45 : r; c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
  c.closePath(); c.fill(); c.stroke();
  c.restore();
}
function drawKelp(c, x, base, s, t, phase) {
  c.save();
  const hgt = 150 * s * U;
  for (let strand = 0; strand < 2; strand++) {
    c.beginPath();
    const segs = 14;
    const left = [], right = [];
    for (let i = 0; i <= segs; i++) {
      const f = i / segs;
      const yy = base - f * hgt;
      const sway = Math.sin(t * 0.9 + phase + f * 3 + strand) * 16 * U * f;
      const xx = x + sway + strand * 10 * U;
      const wdt = (7 - 3 * f) * s * U * (0.7 + 0.3 * Math.sin(f * 20));
      left.push([xx - wdt, yy]); right.push([xx + wdt, yy]);
    }
    c.moveTo(left[0][0], left[0][1]);
    for (const p of left) c.lineTo(p[0], p[1]);
    for (let i = right.length - 1; i >= 0; i--) c.lineTo(right[i][0], right[i][1]);
    c.closePath();
    c.fillStyle = strand ? 'rgba(46, 140, 70, 0.85)' : 'rgba(34, 120, 60, 0.9)';
    c.fill();
  }
  c.restore();
}
function drawBackgroundLive(t) {
  ctx.drawImage(bg, 0, 0, W, H);
  // light rays
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 5; i++) {
    const x = ((i * 0.23 + 0.05) * W + Math.sin(t * 0.25 + i) * 30 * U);
    const wdt = (40 + i * 12) * U;
    const g = ctx.createLinearGradient(0, 0, 0, H * 0.9);
    g.addColorStop(0, 'rgba(255,255,230,0.20)'); g.addColorStop(1, 'rgba(255,255,230,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(x, -10); ctx.lineTo(x + wdt, -10); ctx.lineTo(x + wdt * 1.6 - 80 * U, H); ctx.lineTo(x + wdt * 0.2 - 80 * U, H); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
  // kelp (swaying), parallax drift
  const sandTop = H - 46 * U;
  for (const d of bgDeco) if (d.kind === 1) drawKelp(ctx, d.x, sandTop + 8 * U, d.s * 1.1, t, d.x * 0.01);
  // extra kelp at edges
  drawKelp(ctx, W * 0.08, sandTop + 8 * U, 0.8, t, 1.3);
  drawKelp(ctx, W * 0.93, sandTop + 8 * U, 0.95, t, 2.7);
}

// ---------- fish drawing ----------
// Draws a fish facing +x, centred. L = body length in px (already scaled).
function drawFish(c, sp, L, o) {
  const shape = sp.shape;
  const t = o.tail || 0;
  const chomp = o.chomp || 0;        // 0..1 mouth open
  const blink = o.blink || false;
  c.save();
  const outline = shade(sp.body, -0.55);
  c.lineJoin = 'round'; c.lineCap = 'round';
  const lw = Math.max(1.2, L * 0.035);
  c.lineWidth = lw; c.strokeStyle = outline;

  if (shape === 'plankton') {
    c.fillStyle = sp.body;
    c.beginPath(); c.arc(0, 0, L * 0.35, 0, TAU); c.fill(); c.stroke();
    c.strokeStyle = shade(sp.body, -0.3); c.lineWidth = lw * 0.8;
    for (let i = 0; i < 3; i++) { const a = t * 2 + i * 2.1; c.beginPath(); c.moveTo(Math.cos(a) * L * 0.3, Math.sin(a) * L * 0.3); c.lineTo(Math.cos(a) * L * 0.6, Math.sin(a) * L * 0.6); c.stroke(); }
    eye(c, L * 0.08, -L * 0.06, L * 0.13, blink);
    c.restore(); return;
  }

  // proportions
  let bh = 0.34, len = 0.5; // half height ratio, half length
  if (shape === 'slim' || shape === 'cuda') bh = 0.22;
  if (shape === 'long') bh = 0.24;
  if (shape === 'round') bh = 0.4;
  if (shape === 'chunky' || shape === 'grouper') bh = 0.38;
  if (shape === 'flat') bh = 0.36;
  if (shape === 'puffer') bh = 0.44;
  if (shape === 'shark') bh = 0.24;
  if (shape === 'tuna') bh = 0.28;
  const bx = L * len, by = L * bh;
  const wag = Math.sin(t) * 0.35;

  // tail
  c.save();
  c.translate(-bx * 0.85, 0); c.rotate(wag);
  c.fillStyle = sp.fin;
  c.beginPath();
  if (shape === 'shark') {
    c.moveTo(0, 0); c.lineTo(-L * 0.3, -L * 0.3); c.lineTo(-L * 0.22, -L * 0.02); c.lineTo(-L * 0.3, L * 0.16); c.closePath();
  } else if (shape === 'tuna') {
    c.moveTo(0, 0); c.lineTo(-L * 0.26, -L * 0.28); c.lineTo(-L * 0.16, 0); c.lineTo(-L * 0.26, L * 0.28); c.closePath();
  } else {
    c.moveTo(0, 0); c.quadraticCurveTo(-L * 0.2, -L * 0.12, -L * 0.3, -L * 0.24);
    c.quadraticCurveTo(-L * 0.24, 0, -L * 0.3, L * 0.24);
    c.quadraticCurveTo(-L * 0.2, L * 0.12, 0, 0); c.closePath();
  }
  c.fill(); c.stroke();
  c.restore();

  // dorsal fin
  c.fillStyle = sp.fin;
  c.beginPath();
  if (shape === 'shark') {
    c.moveTo(-bx * 0.25, -by * 0.8); c.lineTo(bx * 0.02, -by * 2.3); c.quadraticCurveTo(bx * 0.2, -by * 1.4, bx * 0.32, -by * 0.85); c.closePath();
  } else if (sp.spiny) {
    c.moveTo(-bx * 0.6, -by * 0.75);
    for (let i = 0; i < 5; i++) { const x = -bx * 0.6 + i * bx * 0.22; c.lineTo(x + bx * 0.08, -by * 1.45); c.lineTo(x + bx * 0.2, -by * 0.85); }
    c.closePath();
  } else {
    c.moveTo(-bx * 0.45, -by * 0.8); c.quadraticCurveTo(-bx * 0.1, -by * 1.7, bx * 0.35, -by * 0.85); c.closePath();
  }
  c.fill(); c.stroke();
  // bottom fin
  c.beginPath(); c.moveTo(-bx * 0.3, by * 0.8); c.quadraticCurveTo(-bx * 0.05, by * 1.45, bx * 0.2, by * 0.85); c.closePath(); c.fill(); c.stroke();

  // body
  const g = c.createLinearGradient(0, -by, 0, by);
  g.addColorStop(0, shade(sp.body, 0.25)); g.addColorStop(0.5, sp.body); g.addColorStop(1, shade(sp.body, -0.18));
  c.fillStyle = g;
  c.beginPath();
  if (shape === 'shark' || shape === 'cuda') {
    c.moveTo(-bx, 0);
    c.quadraticCurveTo(-bx * 0.4, -by * 1.05, bx * 0.35, -by * 0.9);
    c.quadraticCurveTo(bx * 0.95, -by * 0.6, bx * (shape === 'cuda' ? 1.2 : 1.12), by * 0.05);
    c.quadraticCurveTo(bx * 0.8, by * 0.9, bx * 0.1, by);
    c.quadraticCurveTo(-bx * 0.6, by * 0.95, -bx, 0);
  } else if (shape === 'flat') {
    c.ellipse(0, 0, bx * 1.05, by * 0.8, 0, 0, TAU);
  } else {
    c.ellipse(0, 0, bx, by, 0, 0, TAU);
  }
  c.closePath(); c.fill();

  // patterns clipped to body
  c.save(); c.clip();
  // belly
  c.fillStyle = sp.belly;
  c.beginPath(); c.ellipse(bx * 0.05, by * 0.62, bx * 0.85, by * 0.5, 0, 0, TAU); c.fill();
  if (sp.stripe) { c.fillStyle = sp.stripe; c.fillRect(-bx * 1.2, -by * 0.12, bx * 2.4, by * 0.22); }
  if (sp.bars) {
    c.fillStyle = sp.bars; c.globalAlpha = 0.55;
    for (let i = -2; i <= 2; i++) { c.save(); c.translate(i * bx * 0.32, 0); c.rotate(0.15); c.fillRect(-bx * 0.05, -by * 1.2, bx * 0.1, by * 2.4); c.restore(); }
    c.globalAlpha = 1;
  }
  if (sp.bands) {
    c.fillStyle = sp.bands; c.strokeStyle = '#222'; c.lineWidth = lw * 0.6;
    for (const px of [-0.45, 0.1, 0.6]) {
      c.beginPath(); c.ellipse(bx * px, 0, bx * 0.1, by * 1.2, 0, 0, TAU); c.fill(); c.stroke();
    }
    c.strokeStyle = outline; c.lineWidth = lw;
  }
  if (sp.spots) {
    c.fillStyle = sp.spots; c.globalAlpha = 0.7;
    for (let i = 0; i < 9; i++) {
      const px = -bx * 0.8 + ((i * 37) % 100) / 100 * bx * 1.5;
      const py = -by * 0.7 + ((i * 53) % 100) / 100 * by * 1.1;
      c.beginPath(); c.arc(px, py, L * 0.035, 0, TAU); c.fill();
    }
    c.globalAlpha = 1;
  }
  if (shape === 'puffer') {
    c.strokeStyle = shade(sp.body, -0.4); c.lineWidth = lw * 0.8;
    for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; c.beginPath(); c.moveTo(Math.cos(a) * bx * 0.95, Math.sin(a) * by * 0.95); c.lineTo(Math.cos(a) * bx * 1.2, Math.sin(a) * by * 1.25); c.stroke(); }
  }
  // shine
  c.fillStyle = 'rgba(255,255,255,0.28)';
  c.beginPath(); c.ellipse(-bx * 0.15, -by * 0.55, bx * 0.45, by * 0.16, -0.1, 0, TAU); c.fill();
  c.restore();

  // body outline
  c.strokeStyle = outline; c.lineWidth = lw;
  c.beginPath();
  if (shape === 'shark' || shape === 'cuda') {
    c.moveTo(-bx, 0);
    c.quadraticCurveTo(-bx * 0.4, -by * 1.05, bx * 0.35, -by * 0.9);
    c.quadraticCurveTo(bx * 0.95, -by * 0.6, bx * (shape === 'cuda' ? 1.2 : 1.12), by * 0.05);
    c.quadraticCurveTo(bx * 0.8, by * 0.9, bx * 0.1, by);
    c.quadraticCurveTo(-bx * 0.6, by * 0.95, -bx, 0);
  } else if (shape === 'flat') c.ellipse(0, 0, bx * 1.05, by * 0.8, 0, 0, TAU);
  else c.ellipse(0, 0, bx, by, 0, 0, TAU);
  c.stroke();

  // pectoral fin (animated)
  c.save();
  c.translate(bx * 0.05, by * 0.25); c.rotate(0.5 + Math.sin(t * 1.3) * 0.3);
  c.fillStyle = sp.fin;
  c.beginPath(); c.ellipse(-bx * 0.12, by * 0.25, bx * 0.22, by * 0.16, 0.6, 0, TAU); c.fill(); c.stroke();
  c.restore();

  // gills on sharks
  if (shape === 'shark') {
    c.strokeStyle = shade(sp.body, -0.4); c.lineWidth = lw * 0.7;
    for (let i = 0; i < 3; i++) { c.beginPath(); c.moveTo(bx * (0.3 + i * 0.08), -by * 0.35); c.quadraticCurveTo(bx * (0.27 + i * 0.08), 0, bx * (0.3 + i * 0.08), by * 0.35); c.stroke(); }
  }

  // mouth
  const front = shape === 'cuda' ? bx * 1.18 : shape === 'shark' ? bx * 1.1 : shape === 'flat' ? bx * 1.03 : bx * 0.99;
  const my = shape === 'shark' ? by * 0.3 : by * 0.1;
  const ml = bx * (shape === 'shark' || sp.bigMouth ? 0.42 : 0.3); // mouth length back from snout
  if (chomp > 0.05) {
    const gap = by * (0.25 + 0.75 * chomp);
    c.fillStyle = '#5a1220'; c.strokeStyle = outline; c.lineWidth = lw;
    const jx = front - ml * 0.9;          // jaw hinge, inside the body
    const ux = front + bx * 0.02, uy = my - gap * 0.12;          // upper lip tip
    const lx = front - ml * 0.05, ly = my + gap * 0.62;          // lower jaw tip
    c.beginPath();
    c.moveTo(jx, my - gap * 0.05);
    c.lineTo(ux, uy);
    c.quadraticCurveTo(front - ml * 0.55, my + gap * 0.12, lx, ly);  // inside of mouth
    c.quadraticCurveTo(jx + ml * 0.2, my + gap * 0.62, jx, my - gap * 0.05); // chin
    c.closePath(); c.fill(); c.stroke();
    c.fillStyle = '#d4506a';
    c.beginPath(); c.ellipse(jx + ml * 0.45, my + gap * 0.3, ml * 0.22, gap * 0.1, 0.3, 0, TAU); c.fill();
    if (sp.predator || sp.bigMouth) {
      c.fillStyle = '#fff';
      for (let i = 0; i < 3; i++) {
        const tx = front - ml * (0.85 - i * 0.28);
        c.beginPath(); c.moveTo(tx, my - gap * 0.3); c.lineTo(tx + ml * 0.08, my + gap * 0.15); c.lineTo(tx + ml * 0.17, my - gap * 0.38); c.closePath(); c.fill();
        c.beginPath(); c.moveTo(tx + ml * 0.05, my + gap * 0.6); c.lineTo(tx + ml * 0.13, my + gap * 0.2); c.lineTo(tx + ml * 0.22, my + gap * 0.55); c.closePath(); c.fill();
      }
    }
  } else {
    c.strokeStyle = outline; c.lineWidth = lw * 0.9;
    c.beginPath();
    if (sp.predator) { c.moveTo(front - ml, my - by * 0.05); c.quadraticCurveTo(front - ml * 0.45, my + by * 0.45, front, my + by * 0.12); }
    else { c.moveTo(front - ml * 0.75, my - by * 0.02); c.quadraticCurveTo(front - ml * 0.3, my + by * 0.3, front, my + by * 0.02); }
    c.stroke();
    // lips hint
    c.fillStyle = shade(sp.body, -0.25);
  }

  // eye
  const ex = shape === 'flat' ? bx * 0.45 : bx * 0.52;
  const ey = shape === 'flat' ? -by * 0.35 : -by * 0.28;
  const er = L * (shape === 'slim' ? 0.075 : 0.095) * (o.bigEye ? 1.15 : 1);
  if (shape !== 'plankton') eye(c, ex, ey, er, blink, sp.predator);
  if (shape === 'flat') eye(c, ex - bx * 0.22, ey - by * 0.05, er * 0.85, blink, false);
  c.restore();
}
function eye(c, x, y, r, blink, angry) {
  c.lineWidth = Math.max(1, r * 0.18);
  if (blink) {
    c.strokeStyle = '#1b1b22'; c.beginPath(); c.arc(x, y, r * 0.8, 0.2, Math.PI - 0.2); c.stroke(); return;
  }
  c.fillStyle = '#fff'; c.strokeStyle = '#2a2a33';
  c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); c.stroke();
  c.fillStyle = '#15151c';
  c.beginPath(); c.arc(x + r * 0.25, y + r * 0.05, r * 0.55, 0, TAU); c.fill();
  c.fillStyle = '#fff';
  c.beginPath(); c.arc(x + r * 0.42, y - r * 0.22, r * 0.22, 0, TAU); c.fill();
  if (angry) {
    c.strokeStyle = '#1b1b22'; c.lineWidth = Math.max(1.2, r * 0.35);
    c.beginPath(); c.moveTo(x - r * 1.1, y - r * 1.5); c.lineTo(x + r * 0.9, y - r * 0.8); c.stroke();
  }
}

// ---------- spawning ----------
function worldW() { return W / U; }
function worldH() { return H / U; }

function playerSize() { return S.player.size; }

function sizeOf(f) { return f.size; }

function relation(f) {
  // 'eat' if player can eat it, 'danger' if it can eat player, 'same' otherwise
  const ps = playerSize();
  if (f.charge) return f.size < ps * 0.95 ? 'eat' : 'danger';
  if (f.size <= ps * 0.86) return 'eat';
  if (f.size >= ps * 1.14) return 'danger';
  return 'same';
}

function spawnFish(key, opts) {
  opts = opts || {};
  const sp = SPECIES[key];
  const fromLeft = opts.fromLeft != null ? opts.fromLeft : Math.random() < 0.5;
  const size = sp.size * (opts.scale || rand(0.92, 1.08));
  const ww = worldW(), wh = worldH();
  const margin = size * 1.2;
  const f = {
    key, sp, size,
    x: fromLeft ? -margin : ww + margin,
    y: opts.y != null ? opts.y : rand(40 + safe.t / U, wh - 60),
    dir: fromLeft ? 1 : -1,
    speed: opts.speed || rand(35, 70) * (sp.predator ? 1.1 : 1) * (size < 25 ? 1.15 : 1),
    phase: rand(0, TAU),
    amp: rand(4, 14),
    tail: rand(0, TAU),
    blink: 0, blinkT: rand(1, 5),
    ediblePred: !!opts.ediblePred,
    charge: !!opts.charge,
    flee: 0,
    dead: false
  };
  if (opts.x != null) f.x = opts.x;
  S.fishes.push(f);
  return f;
}

function currentPool() {
  if (S.mode === 'level') return LEVELS[S.level].pools[S.stage - 1];
  // endless: choose species whose size is around the player
  const ps = playerSize();
  const keys = Object.keys(SPECIES).filter(k => !SPECIES[k].predator);
  const near = keys.filter(k => SPECIES[k].size > ps * 0.25 && SPECIES[k].size < ps * 1.9);
  return near.length ? near : ['tuna', 'lingcod', 'halibut'];
}

function targetCount() {
  const area = (W * H) / (844 * 390);
  return Math.round(clamp(16 * Math.sqrt(area) + 4, 12, 30));
}

function populate(initial) {
  const pool = currentPool();
  const want = targetCount();
  let guard = 0;
  while (S.fishes.filter(f => !f.charge).length < want && guard++ < 60) {
    const key = pool[Math.floor(Math.random() * pool.length)];
    const f = spawnFish(key);
    if (initial) { f.x = rand(0, worldW()); }
  }
}

function levelPredators() {
  if (S.mode === 'level') return LEVELS[S.level].predators;
  return playerSize() > 60 ? ['shark', 'barracuda', 'grouper', 'bigshark'] : ['dogfish', 'barracuda'];
}

function schedulePredator() {
  const list = levelPredators();
  if (!list.length) return;
  const key = list[Math.floor(Math.random() * list.length)];
  const fromLeft = Math.random() < 0.5;
  const y = rand(70 + safe.t / U, worldH() - 80);
  S.warnings.push({ key, fromLeft, y, t: 1.8, max: 1.8 });
  Audio_.warn();
}

function launchPredator(w) {
  const sp = SPECIES[w.key];
  let scale = 1;
  if (S.mode === 'endless') scale = Math.max(1, playerSize() * 1.6 / sp.size);
  const f = spawnFish(w.key, { fromLeft: w.fromLeft, y: w.y, charge: true, speed: 230 * (S.mode === 'level' ? 1 + S.level * 0.03 : 1.1), scale });
  f.amp = 0;
}

function spawnEdiblePredator() {
  if (S.mode !== 'level') return;
  const key = LEVELS[S.level].ediblePred;
  if (!key || S.stage !== 3) return;
  if (S.fishes.some(f => f.ediblePred)) return;
  const sp = SPECIES[key];
  const scale = Math.min(1, playerSize() * 0.72 / sp.size);
  spawnFish(key, { ediblePred: true, scale, speed: 60 });
}

// ---------- game flow ----------
function startLevel(i) {
  S.mode = 'level'; S.level = i; S.stage = 1; S.growth = 0; S.goal = STAGE_GOAL[0];
  S.score = 0; S.lives = 3; S.combo = 0; S.comboTimer = 0;
  S.fishes = []; S.particles = []; S.floaters = []; S.warnings = [];
  S.player = makePlayer(); S.player.invuln = 1.5;
  S.predTimer = 9; S.time = 0;
  populate(true);
  S.screen = 'play'; S.paused = false;
  banner('Level ' + (i + 1), LEVELS[i].name, 2.2);
  pointer.active = false;
}
function startEndless() {
  S.mode = 'endless'; S.level = 0; S.stage = 1; S.endlessStage = 0; S.growth = 0; S.goal = 10;
  S.score = 0; S.lives = 3; S.combo = 0; S.comboTimer = 0;
  S.fishes = []; S.particles = []; S.floaters = []; S.warnings = [];
  S.player = makePlayer(); S.player.size = ENDLESS_SIZES[0]; S.player.targetSize = ENDLESS_SIZES[0]; S.player.invuln = 1.5;
  S.predTimer = 12; S.time = 0; S.newBest = false;
  populate(true);
  S.screen = 'play'; S.paused = false;
  banner('Endless', 'Grow as big as you can!', 2.2);
  pointer.active = false;
}
function banner(a, b, t) { S.banner = { a, b, t, max: t }; }

function addScore(n, x, y, label) {
  S.score += n;
  S.floaters.push({ x, y, text: label || ('+' + n), t: 1.1, max: 1.1, big: n >= 200 });
}

function burst(x, y, color, n, spd) {
  for (let i = 0; i < n; i++) {
    const a = rand(0, TAU), s = rand(0.3, 1) * (spd || 80);
    S.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 20, r: rand(2, 5), t: rand(0.4, 0.8), max: 0.8, color, bubble: false });
  }
}
function bubbleBurst(x, y, n) {
  for (let i = 0; i < n; i++) S.particles.push({ x: x + rand(-6, 6), y: y + rand(-6, 6), vx: rand(-20, 20), vy: rand(-60, -20), r: rand(2, 5.5), t: rand(0.6, 1.2), max: 1.2, bubble: true });
}

function eat(f) {
  const p = S.player;
  f.dead = true;
  p.chomp = 1;
  S.comboTimer = 1.6;
  S.combo++;
  const mult = Math.min(S.combo, 8);
  let base = Math.round(f.size * 1.5);
  if (f.sp.predator) base *= 5;
  const pts = base * mult;
  addScore(pts, f.x, f.y - f.size * 0.4, (mult > 1 ? '+' + pts + '  x' + mult : '+' + pts));
  burst(f.x, f.y, f.sp.body, 8, 90);
  bubbleBurst(p.x + p.face * p.size * 0.5, p.y, 4);
  Audio_.chomp(S.combo);
  // growth
  let g = Math.max(1, Math.round(f.size / 12));
  if (f.sp.predator) g *= 2;
  S.growth += g;
  if (S.growth >= S.goal) growUp();
}

function growUp() {
  S.growth -= S.goal;
  if (S.mode === 'level') {
    if (S.stage < 3) {
      S.stage++;
      S.goal = STAGE_GOAL[S.stage - 1];
      S.player.targetSize = STAGE_SIZE[S.stage - 1];
      Audio_.levelUp();
      banner('You grew!', 'Stage ' + S.stage + ' of 3', 1.6);
      bubbleBurst(S.player.x, S.player.y, 14);
      addScore(250 * S.stage, S.player.x, S.player.y - S.player.size, '+' + 250 * S.stage);
      // remove fish that are now tiny? keep; refresh pool gradually
      if (S.stage === 3) setTimeout(() => { if (S.screen === 'play') spawnEdiblePredator(); }, 2500);
    } else {
      levelComplete();
    }
  } else {
    S.endlessStage++;
    S.stage = S.endlessStage + 1;
    S.goal = Math.round(10 + S.endlessStage * 4);
    S.player.targetSize = ENDLESS_SIZES[Math.min(S.endlessStage, ENDLESS_SIZES.length - 1)] * (S.endlessStage >= ENDLESS_SIZES.length ? 1 + 0.12 * (S.endlessStage - ENDLESS_SIZES.length + 1) : 1);
    Audio_.levelUp();
    banner('You grew!', 'Size ' + S.stage, 1.4);
    bubbleBurst(S.player.x, S.player.y, 14);
    addScore(200 * S.stage, S.player.x, S.player.y - S.player.size);
    // occasional edible predator in endless once big
    if (S.endlessStage >= 4 && S.endlessStage % 2 === 0) {
      const key = 'dogfish';
      spawnFish(key, { ediblePred: true, scale: Math.min(1, S.player.targetSize * 0.7 / SPECIES[key].size) });
    }
  }
}

function levelComplete() {
  const livesBonus = S.lives * 500;
  S.score += livesBonus;
  const stars = S.lives;
  const prev = progress.stars[S.level] || 0;
  progress.stars[S.level] = Math.max(prev, stars);
  progress.best[S.level] = Math.max(progress.best[S.level] || 0, S.score);
  progress.unlocked = Math.max(progress.unlocked, Math.min(LEVELS.length, S.level + 2));
  store.set('progress', progress);
  S.livesBonus = livesBonus;
  S.screen = S.level === LEVELS.length - 1 ? 'win' : 'leveldone';
  Audio_.win();
  pointer.active = false;
}

function hurt() {
  const p = S.player;
  if (p.invuln > 0) return;
  S.lives--;
  S.combo = 0;
  S.shake = 0.4;
  S.flash = 0.35;
  Audio_.hurt();
  burst(p.x, p.y, '#ff5a5a', 14, 140);
  if (S.lives <= 0) {
    if (S.mode === 'endless') {
      S.newBest = S.score > endlessBest;
      if (S.newBest) { endlessBest = S.score; store.set('endlessBest', endlessBest); }
      S.screen = 'endlessover';
    } else S.screen = 'gameover';
    pointer.active = false;
    return;
  }
  p.x = worldW() / 2; p.y = worldH() / 2; p.vx = 0; p.vy = 0;
  p.invuln = 3;
  // push nearby threats away
  for (const f of S.fishes) if (relation(f) === 'danger' && Math.hypot(f.x - p.x, f.y - p.y) < 200) f.x += (f.x < p.x ? -1 : 1) * 220;
  banner('Ouch!', S.lives + (S.lives === 1 ? ' life left' : ' lives left'), 1.2);
}

// ---------- input ----------
const pointer = { active: false, x: 0, y: 0, id: null };
function toWorld(cx, cy) { return { x: cx / U, y: cy / U }; }

function hitButton(cx, cy) {
  for (let i = S.buttons.length - 1; i >= 0; i--) {
    const b = S.buttons[i];
    if (cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h) return b;
  }
  return null;
}

function onDown(cx, cy, id) {
  Audio_.init();
  const b = hitButton(cx, cy);
  if (b) { Audio_.click(); b.action(); return; }
  if (S.screen === 'play') {
    const w = toWorld(cx, cy);
    pointer.active = true; pointer.x = w.x; pointer.y = w.y; pointer.id = id;
  }
}
function onMove(cx, cy, id) {
  if (S.screen === 'play' && pointer.active && (pointer.id === id || id == null)) {
    const w = toWorld(cx, cy);
    pointer.x = w.x; pointer.y = w.y;
  }
}
function onUp(id) { if (pointer.id === id || id == null) { pointer.active = false; pointer.id = null; } }

canvas.addEventListener('touchstart', e => { e.preventDefault(); for (const t of e.changedTouches) onDown(t.clientX, t.clientY, t.identifier); }, { passive: false });
canvas.addEventListener('touchmove', e => { e.preventDefault(); for (const t of e.changedTouches) onMove(t.clientX, t.clientY, t.identifier); }, { passive: false });
canvas.addEventListener('touchend', e => { e.preventDefault(); for (const t of e.changedTouches) onUp(t.identifier); }, { passive: false });
canvas.addEventListener('touchcancel', e => { for (const t of e.changedTouches) onUp(t.identifier); }, { passive: false });
let mouseDown = false;
canvas.addEventListener('mousedown', e => { mouseDown = true; onDown(e.clientX, e.clientY, 'mouse'); });
window.addEventListener('mousemove', e => { if (mouseDown) onMove(e.clientX, e.clientY, 'mouse'); });
window.addEventListener('mouseup', e => { if (mouseDown) { mouseDown = false; onUp('mouse'); } });
document.addEventListener('gesturestart', e => e.preventDefault());
document.addEventListener('dblclick', e => e.preventDefault());
document.addEventListener('contextmenu', e => e.preventDefault());
window.addEventListener('keydown', e => {
  if (e.key === 'Escape' || e.key === 'p') { if (S.screen === 'play') S.screen = 'pause'; else if (S.screen === 'pause') S.screen = 'play'; }
});
document.addEventListener('visibilitychange', () => { if (document.hidden && S.screen === 'play') { S.screen = 'pause'; pointer.active = false; } });

// ---------- update ----------
function update(dt) {
  S.time += dt;
  const t = S.time;
  // ambient bubbles
  if (Math.random() < dt * 6) S.bubbles.push({ x: rand(0, W), y: H + 10, r: rand(2, 6) * U, vy: rand(20, 45) * U, ph: rand(0, TAU) });
  for (const b of S.bubbles) { b.y -= b.vy * dt; b.x += Math.sin(t * 2 + b.ph) * 8 * U * dt; }
  S.bubbles = S.bubbles.filter(b => b.y > -20);

  for (const q of S.particles) { q.t -= dt; q.x += q.vx * dt; q.y += q.vy * dt; if (q.bubble) q.vy -= 10 * dt; else { q.vy += 60 * dt; q.vx *= 0.98; } }
  S.particles = S.particles.filter(q => q.t > 0);
  for (const q of S.floaters) { q.t -= dt; q.y -= 28 * dt; }
  S.floaters = S.floaters.filter(q => q.t > 0);
  if (S.banner) { S.banner.t -= dt; if (S.banner.t <= 0) S.banner = null; }
  S.shake = Math.max(0, S.shake - dt);
  S.flash = Math.max(0, S.flash - dt);

  if (S.screen !== 'play') {
    // idle fish on menus
    if (S.screen === 'title' || S.screen === 'levels') updateAmbient(dt);
    return;
  }

  const p = S.player;
  const ww = worldW(), wh = worldH();

  // player movement: smooth steering toward finger
  p.size = lerp(p.size, p.targetSize, 1 - Math.exp(-dt * 3));
  const maxSpeed = 250 + p.size * 0.6;
  if (pointer.active) {
    const dx = pointer.x - p.x, dy = pointer.y - p.y;
    const d = Math.hypot(dx, dy);
    const slow = Math.max(18, p.size * 0.45);
    const want = maxSpeed * clamp(d / slow, 0, 1);
    const dvx = d > 0.01 ? dx / d * want : 0, dvy = d > 0.01 ? dy / d * want : 0;
    const k = 1 - Math.exp(-dt * 7);
    p.vx += (dvx - p.vx) * k; p.vy += (dvy - p.vy) * k;
  } else {
    const k = 1 - Math.exp(-dt * 3);
    p.vx += (0 - p.vx) * k; p.vy += (0 - p.vy) * k;
  }
  p.x += p.vx * dt; p.y += p.vy * dt;
  const m = p.size * 0.5;
  const top = 34 + safe.t / U + p.size * 0.3, bot = wh - 20 - safe.b / U - p.size * 0.25;
  if (p.x < m) { p.x = m; p.vx = Math.max(0, p.vx); }
  if (p.x > ww - m) { p.x = ww - m; p.vx = Math.min(0, p.vx); }
  if (p.y < top) { p.y = top; p.vy = Math.max(0, p.vy); }
  if (p.y > bot) { p.y = bot; p.vy = Math.min(0, p.vy); }
  const spd = Math.hypot(p.vx, p.vy);
  if (Math.abs(p.vx) > 12) p.face = p.vx > 0 ? 1 : -1;
  const wantTilt = spd > 8 ? clamp(p.vy / Math.max(spd, 1), -1, 1) * 0.55 : 0;
  p.tilt = lerp(p.tilt, wantTilt, 1 - Math.exp(-dt * 8));
  p.tail += dt * (8 + spd * 0.05);
  p.chomp = Math.max(0, p.chomp - dt * 4);
  p.invuln = Math.max(0, p.invuln - dt);
  p.bubbleT -= dt;
  if (p.bubbleT <= 0 && spd > 30) { p.bubbleT = rand(0.25, 0.6); S.particles.push({ x: p.x - p.face * p.size * 0.45, y: p.y + rand(-3, 3), vx: -p.face * 10, vy: -18, r: rand(1.5, 3.5), t: 0.9, max: 0.9, bubble: true }); }

  // combo
  if (S.comboTimer > 0) { S.comboTimer -= dt; if (S.comboTimer <= 0) S.combo = 0; }

  // spawn maintenance
  S.spawnTimer -= dt;
  if (S.spawnTimer <= 0) { S.spawnTimer = 0.5; populate(false); }
  // edible predator respawn if missed
  if (S.mode === 'level' && S.stage === 3 && LEVELS[S.level].ediblePred && !S.fishes.some(f => f.ediblePred)) {
    S.edibleTimer = (S.edibleTimer || 6) - dt;
    if (S.edibleTimer <= 0) { spawnEdiblePredator(); S.edibleTimer = 7; }
  }

  // predators
  if (levelPredators().length) {
    S.predTimer -= dt;
    if (S.predTimer <= 0) {
      schedulePredator();
      const base = S.mode === 'level' ? Math.max(6, 13 - S.level * 0.7) : Math.max(6, 12 - S.endlessStage * 0.5);
      S.predTimer = rand(base * 0.8, base * 1.2);
    }
  }
  for (const w of S.warnings) { w.t -= dt; if (w.t <= 0 && !w.done) { w.done = true; launchPredator(w); } }
  S.warnings = S.warnings.filter(w => !w.done);

  // fish update
  for (const f of S.fishes) {
    const rel = relation(f);
    let vx = f.dir * f.speed;
    f.phase += dt * 1.6;
    let vy = Math.cos(f.phase) * f.amp * 0.6;
    // small fish flee when player is close
    if (rel === 'eat' && !f.charge) {
      const dx = f.x - p.x, dy = f.y - p.y, d = Math.hypot(dx, dy);
      const fear = 90 + p.size;
      if (d < fear && p.invuln <= 0.0) {
        f.flee = 1;
        const away = d > 0.1 ? dx / d : f.dir;
        vx = away * f.speed * 1.9;
        vy += (d > 0.1 ? dy / d : 0) * f.speed * 1.2;
        if (Math.abs(away) > 0.3) f.dir = away > 0 ? 1 : -1;
      } else f.flee = 0;
    }
    // bigger fish gently steer toward player when close (not charging bosses)
    if (rel === 'danger' && !f.charge && p.invuln <= 0) {
      const dx = p.x - f.x, dy = p.y - f.y, d = Math.hypot(dx, dy);
      if (d < 170 + f.size && Math.sign(dx) === f.dir) vy += clamp(dy / 60, -1, 1) * f.speed * 0.7;
    }
    if (f.charge) vx = f.dir * f.speed;
    f.x += vx * dt; f.y += vy * dt;
    f.vx = vx;
    if (Math.abs(vx) > 5) f.dir = vx > 0 ? 1 : -1;
    const topF = 30 + safe.t / U, botF = wh - 40;
    if (f.y < topF) f.y = topF; if (f.y > botF) f.y = botF;
    f.tail += dt * (7 + f.speed * 0.06 + (f.flee ? 6 : 0));
    f.blinkT -= dt;
    if (f.blinkT <= 0) { f.blink = 0.12; f.blinkT = rand(2, 6); }
    f.blink = Math.max(0, f.blink - dt);
    if (f.vy === undefined) f.vy = 0;
    f.tilt = clamp(vy / Math.max(Math.abs(vx), 20), -1, 1) * 0.4;

    const off = f.size * 1.6;
    if ((f.dir > 0 && f.x > ww + off) || (f.dir < 0 && f.x < -off) || (f.flee && (f.x < -off || f.x > ww + off))) f.dead = true;

    // collisions with player
    if (!f.dead) {
      const dx = f.x - p.x, dy = f.y - p.y;
      const rr = p.size * 0.42 + f.size * 0.36;
      if (dx * dx + dy * dy < rr * rr) {
        if (rel === 'eat') eat(f);
        else if (rel === 'danger') { if (p.invuln <= 0) hurt(); }
        else {
          // similar size: bump apart
          const d = Math.hypot(dx, dy) || 1;
          f.x += dx / d * 3; p.x -= dx / d * 1.5;
        }
      }
    }
  }
  S.fishes = S.fishes.filter(f => !f.dead);
}

// ambient swimmers for title screen
let ambient = [];
function updateAmbient(dt) {
  if (ambient.length < 9) {
    const keys = ['fry', 'herring', 'clownfish', 'perch', 'rockfish', 'salmon', 'shark', 'anchovy'];
    const key = keys[ambient.length % keys.length];
    const fromLeft = Math.random() < 0.5;
    ambient.push({ key, sp: SPECIES[key], x: fromLeft ? -80 : worldW() + 80, y: rand(60, worldH() - 70), dir: fromLeft ? 1 : -1, speed: rand(30, 70), tail: rand(0, TAU), phase: rand(0, TAU), size: SPECIES[key].size * (key === 'shark' ? 0.9 : 1.1) });
  }
  for (const f of ambient) { f.x += f.dir * f.speed * dt; f.tail += dt * 9; f.phase += dt * 1.5; f.y += Math.cos(f.phase) * 6 * dt; }
  ambient = ambient.filter(f => f.x > -200 && f.x < worldW() + 200);
}

// ---------- UI ----------
let ui = {};
function layoutUI() { ui.portrait = H > W; }

function rr(c, x, y, w, h, r) {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
function text(str, x, y, size, color, align, weight, stroke) {
  ctx.font = (weight || 800) + ' ' + size + 'px ' + FONT;
  ctx.textAlign = align || 'center'; ctx.textBaseline = 'middle';
  if (stroke) { ctx.lineJoin = 'round'; ctx.lineWidth = size * 0.18; ctx.strokeStyle = stroke; ctx.strokeText(str, x, y); }
  ctx.fillStyle = color; ctx.fillText(str, x, y);
}

function button(label, x, y, w, h, action, style) {
  style = style || {};
  const r = h * 0.32;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.3)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3;
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  const base = style.primary ? ['#ffd24a', '#ff9f1c'] : style.danger ? ['#ff8a80', '#e04b3c'] : ['#ffffff', '#d6ecff'];
  g.addColorStop(0, base[0]); g.addColorStop(1, base[1]);
  rr(ctx, x, y, w, h, r); ctx.fillStyle = g; ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 2.5; ctx.strokeStyle = style.primary ? '#b8650a' : '#2a6fb0'; ctx.stroke();
  // gloss
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  rr(ctx, x + 4, y + 3, w - 8, h * 0.38, r * 0.7); ctx.fill();
  ctx.restore();
  if (style.locked) { ctx.save(); rr(ctx, x, y, w, h, r); ctx.fillStyle = 'rgba(10,40,80,0.55)'; ctx.fill(); ctx.restore(); }
  text(label, x + w / 2, y + h / 2 + 1, style.font || h * 0.42, style.locked ? '#cfd8e3' : style.primary ? '#5a2d00' : '#0d3f73', 'center', 800);
  if (!style.locked) S.buttons.push({ x, y, w, h, action });
}

function iconButton(kind, x, y, s, action) {
  ctx.save();
  ctx.beginPath(); ctx.arc(x + s / 2, y + s / 2, s / 2, 0, TAU);
  ctx.fillStyle = 'rgba(5, 40, 85, 0.55)'; ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.strokeStyle = '#fff';
  const cx = x + s / 2, cy = y + s / 2;
  if (kind === 'pause') { ctx.fillRect(cx - s * 0.17, cy - s * 0.22, s * 0.11, s * 0.44); ctx.fillRect(cx + s * 0.06, cy - s * 0.22, s * 0.11, s * 0.44); }
  else if (kind === 'sound' || kind === 'muted') {
    ctx.beginPath(); ctx.moveTo(cx - s * 0.25, cy - s * 0.1); ctx.lineTo(cx - s * 0.12, cy - s * 0.1); ctx.lineTo(cx + s * 0.02, cy - s * 0.24); ctx.lineTo(cx + s * 0.02, cy + s * 0.24); ctx.lineTo(cx - s * 0.12, cy + s * 0.1); ctx.lineTo(cx - s * 0.25, cy + s * 0.1); ctx.closePath(); ctx.fill();
    ctx.lineWidth = 2.2;
    if (kind === 'sound') { ctx.beginPath(); ctx.arc(cx + s * 0.05, cy, s * 0.14, -0.9, 0.9); ctx.stroke(); ctx.beginPath(); ctx.arc(cx + s * 0.05, cy, s * 0.24, -0.9, 0.9); ctx.stroke(); }
    else { ctx.beginPath(); ctx.moveTo(cx + s * 0.1, cy - s * 0.12); ctx.lineTo(cx + s * 0.28, cy + s * 0.12); ctx.moveTo(cx + s * 0.28, cy - s * 0.12); ctx.lineTo(cx + s * 0.1, cy + s * 0.12); ctx.stroke(); }
  }
  ctx.restore();
  S.buttons.push({ x: x - 4, y: y - 4, w: s + 8, h: s + 8, action });
}

function drawHUD() {
  const p = S.player;
  const top = safe.t + 8, left = safe.l + 10, right = W - safe.r - 10;
  const fs = clamp(17 * U, 13, 24);
  // score panel
  ctx.save();
  rr(ctx, left, top, 150 * U, 34 * U, 10 * U); ctx.fillStyle = 'rgba(5,40,85,0.5)'; ctx.fill();
  text('Score ' + S.score, left + 12 * U, top + 17 * U, fs, '#fff', 'left', 800);
  // lives
  for (let i = 0; i < 3; i++) {
    ctx.save(); ctx.translate(left + 18 * U + i * 26 * U, top + 50 * U); ctx.globalAlpha = i < S.lives ? 1 : 0.25;
    drawFish(ctx, PLAYER, 24 * U, { tail: S.time * 6 + i, bigEye: true });
    ctx.restore();
  }
  // growth bar
  const bw = Math.min(260 * U, W * 0.34), bh = 20 * U;
  const bx = W / 2 - bw / 2, by = top + 4 * U;
  rr(ctx, bx - 3, by - 3, bw + 6, bh + 6, bh / 2 + 3); ctx.fillStyle = 'rgba(5,40,85,0.6)'; ctx.fill();
  const frac = clamp(S.growth / S.goal, 0, 1);
  if (frac > 0) {
    ctx.save(); rr(ctx, bx, by, bw, bh, bh / 2); ctx.clip();
    const g = ctx.createLinearGradient(bx, 0, bx + bw, 0); g.addColorStop(0, '#8ef06a'); g.addColorStop(1, '#ffe14d');
    ctx.fillStyle = g; ctx.fillRect(bx, by, bw * frac, bh);
    ctx.restore();
  }
  ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,0.8)'; rr(ctx, bx, by, bw, bh, bh / 2); ctx.stroke();
  const label = S.mode === 'level' ? 'Level ' + (S.level + 1) + '  ·  Stage ' + S.stage + '/3' : 'Size ' + S.stage;
  text(label, W / 2, by + bh + 14 * U, fs * 0.85, '#fff', 'center', 800, 'rgba(5,40,85,0.7)');
  ctx.restore();
  // buttons
  const bs = clamp(40 * U, 36, 52);
  iconButton('pause', right - bs, top, bs, () => { S.screen = 'pause'; pointer.active = false; });
  iconButton(muted ? 'muted' : 'sound', right - bs * 2 - 10, top, bs, () => { muted = !muted; store.set('muted', muted); });
  // combo
  if (S.combo > 1) {
    const a = clamp(S.comboTimer / 0.4, 0, 1);
    ctx.save(); ctx.globalAlpha = a;
    text('Combo x' + Math.min(S.combo, 8), W / 2, by + bh + 38 * U, fs * 1.3, '#ffe14d', 'center', 900, 'rgba(120,50,0,0.8)');
    ctx.restore();
  }
}

function drawWarnings() {
  for (const w of S.warnings) {
    const blink = Math.sin(S.time * 18) > -0.3;
    const y = w.y * U;
    const x = w.fromLeft ? safe.l + 30 * U : W - safe.r - 30 * U;
    // edge flash
    ctx.save();
    const g = w.fromLeft ? ctx.createLinearGradient(0, 0, 70 * U, 0) : ctx.createLinearGradient(W, 0, W - 70 * U, 0);
    g.addColorStop(0, blink ? 'rgba(255,50,40,0.55)' : 'rgba(255,50,40,0.15)'); g.addColorStop(1, 'rgba(255,50,40,0)');
    ctx.fillStyle = g; ctx.fillRect(w.fromLeft ? 0 : W - 70 * U, 0, 70 * U, H);
    if (blink) {
      ctx.translate(x, y);
      if (!w.fromLeft) ctx.scale(-1, 1);
      ctx.fillStyle = '#ff3b30'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(18 * U, 0); ctx.lineTo(-6 * U, -18 * U); ctx.lineTo(-6 * U, -8 * U); ctx.lineTo(-22 * U, -8 * U); ctx.lineTo(-22 * U, 8 * U); ctx.lineTo(-6 * U, 8 * U); ctx.lineTo(-6 * U, 18 * U); ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
    text('!', x, y - 30 * U, 22 * U, '#fff', 'center', 900, '#c0180e');
    text(SPECIES[w.key].name + '!', x + (w.fromLeft ? 40 * U : -40 * U), y + 34 * U, 15 * U, '#fff', 'center', 800, '#c0180e');
  }
}

function drawFishEntity(f) {
  const rel = S.screen === 'play' ? relation(f) : 'same';
  const L = f.size * U;
  ctx.save();
  ctx.translate(f.x * U, f.y * U);
  // indicators
  if (S.screen === 'play') {
    if (rel === 'eat') {
      ctx.save();
      ctx.strokeStyle = f.ediblePred ? 'rgba(255, 215, 60, 0.95)' : 'rgba(160, 255, 120, 0.8)';
      ctx.lineWidth = f.ediblePred ? 3.5 : 2.2;
      ctx.setLineDash(f.ediblePred ? [] : [6, 5]);
      ctx.lineDashOffset = -S.time * 12;
      ctx.beginPath(); ctx.ellipse(0, 0, L * 0.72, L * 0.46, 0, 0, TAU); ctx.stroke();
      ctx.restore();
    } else if (rel === 'danger') {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 70, 60, ' + (0.55 + 0.25 * Math.sin(S.time * 6)) + ')';
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.ellipse(0, 0, L * 0.72, L * 0.46, 0, 0, TAU); ctx.stroke();
      ctx.restore();
    }
  }
  if (f.dir < 0) ctx.scale(-1, 1);
  ctx.rotate(f.tilt || 0);
  drawFish(ctx, f.sp, L, { tail: f.tail, blink: f.blink > 0, chomp: rel === 'danger' && S.screen === 'play' ? 0.35 : 0 });
  ctx.restore();
  if (f.ediblePred && S.screen === 'play') text('BONUS', f.x * U, (f.y - f.size * 0.55) * U, 12 * U, '#ffe14d', 'center', 900, 'rgba(90,45,0,0.8)');
}

function drawPlayer() {
  const p = S.player;
  if (p.invuln > 0 && Math.floor(S.time * 10) % 2 === 0) return;
  ctx.save();
  ctx.translate(p.x * U, p.y * U);
  if (p.face < 0) ctx.scale(-1, 1);
  ctx.rotate(p.tilt * p.face);
  drawFish(ctx, PLAYER, p.size * U, { tail: p.tail, chomp: p.chomp, bigEye: true });
  ctx.restore();
}

function drawParticles() {
  for (const q of S.particles) {
    const a = clamp(q.t / q.max, 0, 1);
    ctx.save(); ctx.globalAlpha = a;
    if (q.bubble) {
      ctx.strokeStyle = 'rgba(230,245,255,0.9)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(q.x * U, q.y * U, q.r * U, 0, TAU); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.beginPath(); ctx.arc(q.x * U - q.r * 0.3 * U, q.y * U - q.r * 0.3 * U, q.r * 0.25 * U, 0, TAU); ctx.fill();
    } else {
      ctx.fillStyle = q.color; ctx.beginPath(); ctx.arc(q.x * U, q.y * U, q.r * U * a, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }
  for (const b of S.bubbles) {
    ctx.strokeStyle = 'rgba(230,245,255,0.55)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, TAU); ctx.stroke();
  }
  for (const q of S.floaters) {
    ctx.save(); ctx.globalAlpha = clamp(q.t / 0.4, 0, 1);
    text(q.text, q.x * U, q.y * U, (q.big ? 24 : 18) * U, q.big ? '#ffe14d' : '#fff', 'center', 900, 'rgba(5,40,85,0.85)');
    ctx.restore();
  }
}

function drawBanner() {
  if (!S.banner) return;
  const b = S.banner;
  const k = b.max - b.t;
  const a = Math.min(1, k / 0.25, b.t / 0.4);
  const pop = 1 + 0.15 * Math.max(0, 1 - k / 0.25);
  ctx.save(); ctx.globalAlpha = clamp(a, 0, 1);
  ctx.translate(W / 2, H * 0.36); ctx.scale(pop, pop);
  text(b.a, 0, 0, clamp(46 * U, 30, 64), '#ffe14d', 'center', 900, '#0a3d78');
  text(b.b, 0, 44 * U, clamp(22 * U, 16, 30), '#fff', 'center', 800, '#0a3d78');
  ctx.restore();
}

function panel(w, h) {
  const x = W / 2 - w / 2, y = H / 2 - h / 2;
  ctx.save();
  ctx.fillStyle = 'rgba(3, 25, 55, 0.45)'; ctx.fillRect(0, 0, W, H);
  ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 20; ctx.shadowOffsetY = 6;
  const g = ctx.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, 'rgba(30, 130, 210, 0.95)'); g.addColorStop(1, 'rgba(10, 70, 150, 0.95)');
  rr(ctx, x, y, w, h, 22); ctx.fillStyle = g; ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.stroke();
  ctx.restore();
  return { x, y, w, h };
}

function drawTitle() {
  for (const f of ambient) drawFishEntity(f);
  drawParticles();
  const portrait = H > W;
  const cx = W / 2;
  const titleY = portrait ? H * 0.2 : H * 0.22;
  const ts = clamp(Math.min(W / 9, H / 5.2), 34, 92);
  ctx.save();
  ctx.translate(cx, titleY); ctx.rotate(-0.03);
  // title fish
  ctx.save(); ctx.translate(-ts * 2.9, ts * 0.05); drawFish(ctx, PLAYER, ts * 1.25, { tail: S.time * 8, chomp: 0.5 + 0.5 * Math.sin(S.time * 5), bigEye: true }); ctx.restore();
  text('Feeding', 0, -ts * 0.5, ts, '#ffe14d', 'center', 900, '#0a3d78');
  text('Frenzy', 0, ts * 0.52, ts * 1.1, '#ff9a2e', 'center', 900, '#0a3d78');
  ctx.restore();

  const bw = clamp(230 * U, 190, 300), bh = clamp(56 * U, 46, 66);
  let y = portrait ? H * 0.42 : H * 0.5;
  button('Level Mode', cx - bw / 2, y, bw, bh, () => { S.screen = 'levels'; }, { primary: true });
  y += bh + 14 * U;
  button('Endless Mode', cx - bw / 2, y, bw, bh, () => startEndless());
  y += bh + 18 * U;
  const unlocked = progress.unlocked;
  text('Levels unlocked: ' + unlocked + ' / ' + LEVELS.length + '     Endless best: ' + endlessBest, cx, y, clamp(15 * U, 12, 20), '#fff', 'center', 700, 'rgba(5,40,85,0.7)');
  text('Swim toward your finger. Eat fish smaller than you!', cx, H - safe.b - 22 * U, clamp(15 * U, 12, 20), '#e6f4ff', 'center', 700, 'rgba(5,40,85,0.7)');
  const bs = clamp(40 * U, 36, 52);
  iconButton(muted ? 'muted' : 'sound', W - safe.r - bs - 10, safe.t + 8, bs, () => { muted = !muted; store.set('muted', muted); });
}

function drawLevels() {
  for (const f of ambient) drawFishEntity(f);
  const portrait = H > W;
  const cols = portrait ? 2 : 5, rows = portrait ? 5 : 2;
  const pw = Math.min(W - safe.l - safe.r - 20, cols * 130 * U + 40), ph = Math.min(H - safe.t - safe.b - 16, rows * 90 * U + 130 * U);
  const pn = panel(pw, ph);
  text('Choose a Level', W / 2, pn.y + 32 * U, clamp(28 * U, 20, 36), '#ffe14d', 'center', 900, '#0a3d78');
  const gap = 10 * U;
  const cw = (pw - 40 - gap * (cols - 1)) / cols, ch = Math.min(cw * 0.75, (ph - 120 * U - gap * (rows - 1)) / rows);
  const gx = pn.x + 20, gy = pn.y + 60 * U;
  for (let i = 0; i < LEVELS.length; i++) {
    const c = i % cols, r = Math.floor(i / cols);
    const x = gx + c * (cw + gap), y = gy + r * (ch + gap);
    const locked = i + 1 > progress.unlocked;
    button('', x, y, cw, ch, () => startLevel(i), { locked, primary: !locked && i + 1 === progress.unlocked });
    if (!locked) text(String(i + 1), x + cw / 2, y + ch * 0.5, ch * 0.4, '#0d3f73', 'center', 900);
    if (locked) {
      // padlock
      ctx.save(); ctx.translate(x + cw / 2, y + ch / 2);
      ctx.fillStyle = '#dfe8f2'; ctx.strokeStyle = '#dfe8f2'; ctx.lineWidth = 3;
      const s = ch * 0.22;
      rr(ctx, -s, -s * 0.2, s * 2, s * 1.5, 3); ctx.fill();
      ctx.beginPath(); ctx.arc(0, -s * 0.2, s * 0.65, Math.PI, 0); ctx.stroke();
      ctx.restore();
    } else {
      const st = progress.stars[i] || 0;
      for (let k = 0; k < 3; k++) drawMiniStar(x + cw / 2 + (k - 1) * ch * 0.22, y + ch * 0.8, ch * 0.09, k < st);
      ctx.save(); ctx.font = '700 ' + Math.min(cw * 0.125, 13 * U) + 'px ' + FONT;
      let nm = LEVELS[i].name; const maxw = cw - 12;
      if (ctx.measureText(nm).width > maxw) nm = nm.split(' ')[0];
      ctx.restore();
      text(nm, x + cw / 2, y + ch * 0.19, Math.min(cw * 0.125, 13 * U), '#0d3f73', 'center', 700);
    }
  }
  const bw = 140 * U, bh = 42 * U;
  button('Back', W / 2 - bw / 2, pn.y + ph - bh - 12 * U, bw, bh, () => { S.screen = 'title'; });
}
function drawMiniStar(x, y, r, on) {
  ctx.save(); ctx.translate(x, y);
  ctx.beginPath();
  for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5 - Math.PI / 2; const rr2 = i % 2 ? r * 0.45 : r; ctx.lineTo(Math.cos(a) * rr2, Math.sin(a) * rr2); }
  ctx.closePath();
  ctx.fillStyle = on ? '#ffe14d' : 'rgba(13,63,115,0.25)'; ctx.fill();
  ctx.lineWidth = 1; ctx.strokeStyle = on ? '#b8650a' : 'rgba(13,63,115,0.3)'; ctx.stroke();
  ctx.restore();
}

function drawPause() {
  const pw = Math.min(W - 30, 340 * U), ph = Math.min(H - 20, 300 * U);
  const pn = panel(pw, ph);
  text('Paused', W / 2, pn.y + 42 * U, clamp(34 * U, 24, 44), '#ffe14d', 'center', 900, '#0a3d78');
  const bw = pw * 0.7, bh = clamp(48 * U, 40, 58);
  let y = pn.y + 80 * U;
  button('Resume', W / 2 - bw / 2, y, bw, bh, () => { S.screen = 'play'; }, { primary: true }); y += bh + 12 * U;
  button(muted ? 'Sound: Off' : 'Sound: On', W / 2 - bw / 2, y, bw, bh, () => { muted = !muted; store.set('muted', muted); }); y += bh + 12 * U;
  button('Quit to Title', W / 2 - bw / 2, y, bw, bh, () => { S.screen = 'title'; });
}

function drawEnd(kind) {
  const pw = Math.min(W - 30, 400 * U), ph = Math.min(H - safe.t - safe.b - 16, 320 * U);
  const pn = panel(pw, ph);
  const cx = W / 2;
  let title, sub;
  if (kind === 'leveldone') { title = 'Level Complete!'; sub = LEVELS[S.level].name; }
  else if (kind === 'win') { title = 'You Win!'; sub = 'King of the Sea!'; }
  else if (kind === 'gameover') { title = 'Game Over'; sub = 'Level ' + (S.level + 1) + ' · ' + LEVELS[S.level].name; }
  else { title = 'Game Over'; sub = S.newBest ? 'New endless best!' : 'Endless best: ' + endlessBest; }
  text(title, cx, pn.y + 40 * U, clamp(34 * U, 24, 44), kind === 'gameover' || kind === 'endlessover' ? '#ffb3a8' : '#ffe14d', 'center', 900, '#0a3d78');
  text(sub, cx, pn.y + 78 * U, clamp(18 * U, 14, 24), '#fff', 'center', 700);
  if (kind === 'leveldone' || kind === 'win') {
    for (let k = 0; k < 3; k++) drawMiniStar(cx + (k - 1) * 40 * U, pn.y + 112 * U, k === 1 ? 18 * U : 14 * U, k < S.lives);
  }
  text('Score: ' + S.score + (kind === 'leveldone' || kind === 'win' ? '   (lives bonus +' + (S.livesBonus || 0) + ')' : ''), cx, pn.y + (kind === 'leveldone' || kind === 'win' ? 150 : 118) * U, clamp(20 * U, 15, 26), '#fff', 'center', 800);
  const bh = clamp(48 * U, 40, 58), bw = (pw - 50) / 2;
  const y = pn.y + ph - bh - 18 * U;
  if (kind === 'leveldone') {
    button('Next Level', cx + 6, y, bw, bh, () => startLevel(S.level + 1), { primary: true });
    button('Title', cx - bw - 6, y, bw, bh, () => { S.screen = 'title'; });
  } else if (kind === 'win') {
    button('Title', cx - bw / 2, y, bw, bh, () => { S.screen = 'title'; }, { primary: true });
  } else if (kind === 'gameover') {
    button('Try Again', cx + 6, y, bw, bh, () => startLevel(S.level), { primary: true });
    button('Title', cx - bw - 6, y, bw, bh, () => { S.screen = 'title'; });
  } else {
    button('Play Again', cx + 6, y, bw, bh, () => startEndless(), { primary: true });
    button('Title', cx - bw - 6, y, bw, bh, () => { S.screen = 'title'; });
  }
}

function render() {
  S.buttons = [];
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.save();
  if (S.shake > 0) ctx.translate(rand(-1, 1) * 8 * S.shake * U * 2, rand(-1, 1) * 8 * S.shake * U * 2);
  drawBackgroundLive(S.time);

  if (S.screen === 'title') { drawTitle(); ctx.restore(); return; }
  if (S.screen === 'levels') { drawTitle_bg_only(); drawLevels(); ctx.restore(); return; }

  // gameplay
  const sorted = S.fishes.slice().sort((a, b) => a.size - b.size);
  for (const f of sorted) if (f.size <= S.player.size) drawFishEntity(f);
  drawPlayer();
  for (const f of sorted) if (f.size > S.player.size) drawFishEntity(f);
  drawParticles();
  drawWarnings();
  drawHUD();
  drawBanner();
  if (S.time < 6 && S.screen === 'play' && S.mode === 'level' && S.level === 0) {
    ctx.save(); ctx.globalAlpha = clamp(6 - S.time, 0, 1);
    text('Green ring = safe to eat · Red ring = danger', W / 2, H - safe.b - 20 * U, clamp(15 * U, 12, 20), '#fff', 'center', 700, 'rgba(5,40,85,0.75)');
    ctx.restore();
  }
  if (S.flash > 0) { ctx.fillStyle = 'rgba(255,40,40,' + (S.flash * 0.8) + ')'; ctx.fillRect(0, 0, W, H); }

  if (S.screen === 'pause') drawPause();
  else if (S.screen === 'leveldone' || S.screen === 'win' || S.screen === 'gameover' || S.screen === 'endlessover') drawEnd(S.screen);
  ctx.restore();
}
function drawTitle_bg_only() { for (const f of ambient) drawFishEntity(f); }

// ---------- loop ----------
let last = performance.now();
function frame(now) {
  let dt = (now - last) / 1000; last = now;
  if (dt > 0.05) dt = 0.05;
  update(dt);
  render();
  requestAnimationFrame(frame);
}

resize();
requestAnimationFrame(frame);

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

// debug/testing hook
window.__frenzie = { S, startLevel, startEndless, SPECIES, LEVELS, relation };
})();

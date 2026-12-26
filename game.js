/* Feeding Frenzy v4 - semi-realistic eat-and-grow fish game. Canvas 2D, no external assets. */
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

// ---------- background (v2, natural) ----------
let bg = null;
let bgDeco = [];
let sandTex = null;
function buildBackground() {
  const w = Math.ceil(W * DPR), h = Math.ceil(H * DPR);
  bg = document.createElement('canvas'); bg.width = w; bg.height = h;
  const c = bg.getContext('2d');
  c.scale(DPR, DPR);
  // depth gradient: sunlit teal near the surface, deeper blue, darker toward the bottom
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#3d8fa6');
  g.addColorStop(0.25, '#2a7593');
  g.addColorStop(0.6, '#1b5878');
  g.addColorStop(1, '#103a56');
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  // distant haze: murky blue band in the middle distance
  const hz = c.createLinearGradient(0, H * 0.45, 0, H * 0.9);
  hz.addColorStop(0, 'rgba(60, 110, 135, 0)');
  hz.addColorStop(0.6, 'rgba(70, 115, 135, 0.28)');
  hz.addColorStop(1, 'rgba(40, 80, 105, 0.1)');
  c.fillStyle = hz; c.fillRect(0, H * 0.45, W, H * 0.5);
  // distant rocky reef silhouettes fading into haze
  for (let layer = 0; layer < 2; layer++) {
    c.fillStyle = layer ? 'rgba(14, 48, 68, 0.45)' : 'rgba(30, 75, 98, 0.35)';
    const base = H * (layer ? 0.9 : 0.84);
    c.beginPath(); c.moveTo(0, H);
    for (let x = 0; x <= W; x += 12) {
      const y = base - Math.abs(Math.sin(x * 0.006 / U + layer * 2)) * 40 * U - Math.sin(x * 0.021 / U + layer) * 12 * U - (layer ? 0 : 10 * U);
      c.lineTo(x, y);
    }
    c.lineTo(W, H); c.fill();
  }
  // sand with ripples
  const sandTop = H - 50 * U;
  const sg = c.createLinearGradient(0, sandTop - 6 * U, 0, H);
  sg.addColorStop(0, '#b3a27c'); sg.addColorStop(0.35, '#a3926c'); sg.addColorStop(1, '#7f7050');
  c.fillStyle = sg;
  c.beginPath(); c.moveTo(0, H);
  for (let x = 0; x <= W + 10; x += 8) c.lineTo(x, sandTop + Math.sin(x * 0.012 / U) * 5 * U + Math.sin(x * 0.004 / U + 2) * 5 * U);
  c.lineTo(W, H); c.fill();
  // ripple lines on sand
  c.strokeStyle = 'rgba(80, 68, 44, 0.22)'; c.lineWidth = 1.5 * U;
  for (let r = 0; r < 4; r++) {
    c.beginPath();
    const yy = sandTop + (12 + r * 9) * U;
    for (let x = 0; x <= W; x += 8) c.lineTo(x, yy + Math.sin(x * 0.03 / U + r * 1.7) * 3 * U);
    c.stroke();
  }
  c.strokeStyle = 'rgba(230, 220, 190, 0.18)'; c.lineWidth = 1.2 * U;
  for (let r = 0; r < 4; r++) {
    c.beginPath();
    const yy = sandTop + (14 + r * 9) * U;
    for (let x = 0; x <= W; x += 8) c.lineTo(x, yy + Math.sin(x * 0.03 / U + r * 1.7) * 3 * U);
    c.stroke();
  }
  // sand grains
  for (let i = 0; i < 260; i++) {
    const x = Math.random() * W, y = sandTop + 4 * U + Math.random() * 50 * U;
    c.fillStyle = Math.random() < 0.5 ? 'rgba(90,75,48,0.28)' : 'rgba(225,215,185,0.3)';
    c.fillRect(x, y, rand(0.8, 1.8) * U, rand(0.8, 1.6) * U);
  }
  // decorations
  const decos = Math.round(W / (110 * U));
  bgDeco = [];
  for (let i = 0; i < decos; i++) {
    const x = (i + 0.5) * W / decos + rand(-30, 30) * U;
    bgDeco.push({ x, kind: i % 4, s: rand(0.8, 1.25), seed: Math.random() * 100 });
  }
  for (const d of bgDeco) {
    if (d.kind === 0) drawRockCluster(c, d.x, sandTop + 8 * U, d.s, d.seed);
    else if (d.kind === 2) drawAnemone(c, d.x, sandTop + 6 * U, d.s * 0.9, d.seed);
    else if (d.kind === 3) drawRockCluster(c, d.x, sandTop + 8 * U, d.s * 0.7, d.seed + 3);
  }
  // eelgrass patches
  for (let i = 0; i < decos; i++) {
    const d = bgDeco[i];
    if (d.kind === 2 || d.kind === 0) drawEelgrassBase(c, d.x + 40 * U, sandTop + 6 * U, d.seed);
  }
  for (let i = 0; i < 3; i++) drawStarfish(c, rand(0, W), sandTop + rand(16, 36) * U, rand(6, 9) * U);
  buildCaustics();
}
function drawRockCluster(c, x, y, s, seed) {
  c.save(); c.translate(x, y); c.scale(s * U, s * U);
  const rocks = [[0, 0, 34, 22], [-26, 4, 18, 12], [28, 5, 16, 10]];
  rocks.forEach((r, i) => {
    const [rx, ry, rw, rh] = r;
    const g = c.createLinearGradient(0, ry - rh, 0, ry + 4);
    g.addColorStop(0, '#6d7068'); g.addColorStop(0.6, '#53564f'); g.addColorStop(1, '#3b3e39');
    c.fillStyle = g;
    c.beginPath();
    const n = 9;
    for (let k = 0; k <= n; k++) {
      const a = Math.PI + (k / n) * Math.PI;
      const wob = 1 + (hrand(seed * 7 + i * 13 + k) - 0.5) * 0.18;
      c.lineTo(rx + Math.cos(a) * rw * wob, ry + Math.sin(a) * rh * wob);
    }
    c.lineTo(rx + rw, ry + 4); c.lineTo(rx - rw, ry + 4);
    c.closePath(); c.fill();
    // algae / encrusting growth
    c.fillStyle = 'rgba(120, 70, 90, 0.35)';
    c.beginPath(); c.ellipse(rx - rw * 0.2, ry - rh * 0.35, rw * 0.35, rh * 0.22, -0.2, 0, TAU); c.fill();
    c.fillStyle = 'rgba(150, 160, 110, 0.25)';
    c.beginPath(); c.ellipse(rx + rw * 0.35, ry - rh * 0.15, rw * 0.25, rh * 0.18, 0.3, 0, TAU); c.fill();
    c.fillStyle = 'rgba(255,255,255,0.08)';
    c.beginPath(); c.ellipse(rx - rw * 0.1, ry - rh * 0.7, rw * 0.4, rh * 0.12, -0.1, 0, TAU); c.fill();
  });
  c.restore();
}
function drawAnemone(c, x, y, s, seed) {
  // muted aggregating anemone / soft coral in natural tones
  c.save(); c.translate(x, y); c.scale(s * U, s * U);
  c.fillStyle = '#8a7a62';
  c.beginPath(); c.moveTo(-12, 2); c.quadraticCurveTo(-10, -16, -8, -18); c.lineTo(8, -18); c.quadraticCurveTo(10, -16, 12, 2); c.closePath(); c.fill();
  const cols = ['#c9b9a0', '#b7a58e', '#d2c3a6'];
  for (let i = 0; i < 16; i++) {
    const a = -Math.PI + (i / 15) * Math.PI;
    const len = 12 + hrand(seed + i) * 8;
    c.strokeStyle = cols[i % 3]; c.lineWidth = 2.4; c.lineCap = 'round';
    c.beginPath(); c.moveTo(Math.cos(a) * 6, -18); c.quadraticCurveTo(Math.cos(a) * len * 0.8, -18 + Math.sin(a) * len * 0.6, Math.cos(a) * len * 1.2, -18 + Math.sin(a) * len); c.stroke();
  }
  c.fillStyle = '#a8967c';
  c.beginPath(); c.ellipse(0, -18, 8, 3, 0, 0, TAU); c.fill();
  c.restore();
}
function drawEelgrassBase(c, x, y, seed) {
  c.save();
  c.strokeStyle = 'rgba(62, 92, 52, 0.75)'; c.lineWidth = 2.2 * U; c.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    const xx = x + (i - 3) * 4 * U;
    const hgt = (40 + hrand(seed + i) * 40) * U;
    c.beginPath(); c.moveTo(xx, y);
    c.quadraticCurveTo(xx + 6 * U, y - hgt * 0.5, xx + (hrand(seed + i * 3) - 0.5) * 24 * U, y - hgt);
    c.stroke();
  }
  c.restore();
}
function drawStarfish(c, x, y, r) {
  c.save(); c.translate(x, y); c.rotate(rand(0, TAU));
  c.fillStyle = '#a4604a';
  c.beginPath();
  for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5 - Math.PI / 2; const rr = i % 2 ? r * 0.45 : r; c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr * 0.7); }
  c.closePath(); c.fill();
  c.fillStyle = 'rgba(230, 200, 170, 0.35)';
  for (let i = 0; i < 5; i++) { const a = i * TAU / 5 - Math.PI / 2; c.beginPath(); c.arc(Math.cos(a) * r * 0.5, Math.sin(a) * r * 0.35, r * 0.1, 0, TAU); c.fill(); }
  c.restore();
}
// bull kelp: stipe with blades
function drawKelp(c, x, base, s, t, phase) {
  c.save();
  const hgt = 190 * s * U;
  const N = 18;
  const spine = [];
  for (let i = 0; i <= N; i++) {
    const f = i / N;
    const sway = Math.sin(t * 0.7 + phase + f * 2.6) * 22 * U * f + Math.sin(t * 1.3 + phase * 2 + f * 5) * 4 * U * f;
    spine.push([x + sway, base - f * hgt]);
  }
  // blades
  for (let i = 2; i <= N; i++) {
    const p = spine[i], q = spine[i - 1];
    const ang = Math.atan2(p[1] - q[1], p[0] - q[0]);
    const side = i % 2 ? 1 : -1;
    const bl = (26 + (i % 3) * 6) * s * U;
    const flut = Math.sin(t * 1.6 + i + phase) * 0.35;
    c.save();
    c.translate(p[0], p[1]);
    c.rotate(ang + side * (1.25 + flut) + (side < 0 ? Math.PI : 0) * 0);
    const dir = side;
    c.fillStyle = i % 3 ? 'rgba(92, 84, 38, 0.82)' : 'rgba(110, 98, 44, 0.8)';
    c.beginPath();
    c.moveTo(0, 0);
    c.quadraticCurveTo(dir * bl * 0.5, -bl * 0.22, dir * bl, -bl * 0.05 + flut * bl * 0.3);
    c.quadraticCurveTo(dir * bl * 0.55, bl * 0.2, 0, 0);
    c.fill();
    c.restore();
  }
  // stipe
  c.strokeStyle = 'rgba(78, 70, 34, 0.95)'; c.lineWidth = 3.2 * s * U; c.lineCap = 'round';
  c.beginPath(); c.moveTo(spine[0][0], spine[0][1]);
  for (const p of spine) c.lineTo(p[0], p[1]);
  c.stroke();
  // pneumatocyst bulb at top
  const top = spine[N];
  c.fillStyle = 'rgba(120, 104, 48, 0.95)';
  c.beginPath(); c.ellipse(top[0], top[1], 5 * s * U, 8 * s * U, 0, 0, TAU); c.fill();
  // holdfast
  c.strokeStyle = 'rgba(60, 52, 28, 0.9)'; c.lineWidth = 2 * U;
  for (let k = -2; k <= 2; k++) { c.beginPath(); c.moveTo(x, base - 4 * U); c.quadraticCurveTo(x + k * 5 * U, base, x + k * 9 * U, base + 3 * U); c.stroke(); }
  c.restore();
}

// caustic light texture, pre-rendered tile
let causticTile = null;
function buildCaustics() {
  const S0 = 256;
  causticTile = document.createElement('canvas'); causticTile.width = S0; causticTile.height = S0;
  const c = causticTile.getContext('2d');
  c.strokeStyle = 'rgba(220, 240, 245, 0.55)';
  c.lineWidth = 2.2;
  c.lineCap = 'round';
  // web of curved cells
  for (let i = 0; i < 26; i++) {
    const cx = hrand(i * 3) * S0, cy = hrand(i * 3 + 1) * S0, r = 18 + hrand(i * 3 + 2) * 26;
    for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) {
      c.beginPath();
      const n = 7;
      for (let k = 0; k <= n; k++) {
        const a = k / n * TAU;
        const rr = r * (1 + 0.25 * Math.sin(a * 3 + i));
        const px = cx + ox * S0 + Math.cos(a) * rr, py = cy + oy * S0 + Math.sin(a) * rr * 0.8;
        if (k === 0) c.moveTo(px, py); else c.lineTo(px, py);
      }
      c.stroke();
    }
  }
  causticPattern = null;
}
let causticPattern = null;
let snow = [];
function drawBackgroundLive(t) {
  ctx.drawImage(bg, 0, 0, W, H);
  // caustic ripples, stronger near the surface and on the sand
  if (causticTile) {
    if (!causticPattern) causticPattern = ctx.createPattern(causticTile, 'repeat');
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const sc = 1.6 * U;
    ctx.globalAlpha = 0.10;
    ctx.translate(Math.sin(t * 0.3) * 30, Math.cos(t * 0.23) * 12);
    ctx.scale(sc, sc * 0.7);
    ctx.fillStyle = causticPattern;
    ctx.fillRect(-60, -40, W / sc + 120, (H * 0.45) / (sc * 0.7));
    ctx.restore();
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.13;
    ctx.translate(Math.cos(t * 0.27) * 26, 0);
    ctx.scale(sc * 1.2, sc * 0.55);
    ctx.fillStyle = causticPattern;
    const y0 = (H - 60 * U) / (sc * 0.55);
    ctx.fillRect(-60, y0, W / (sc * 1.2) + 120, (70 * U) / (sc * 0.55));
    ctx.restore();
  }
  // soft god rays
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 5; i++) {
    const x = ((i * 0.23 + 0.05) * W + Math.sin(t * 0.18 + i * 1.3) * 40 * U);
    const wdt = (50 + i * 14) * U;
    const g = ctx.createLinearGradient(0, 0, 0, H * 0.95);
    g.addColorStop(0, 'rgba(210, 235, 235, 0.13)'); g.addColorStop(0.6, 'rgba(200, 230, 230, 0.05)'); g.addColorStop(1, 'rgba(200, 230, 230, 0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(x, -10); ctx.lineTo(x + wdt, -10); ctx.lineTo(x + wdt * 1.4 - 110 * U, H); ctx.lineTo(x + wdt * 0.1 - 110 * U, H); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
  // kelp
  const sandTop = H - 50 * U;
  for (const d of bgDeco) if (d.kind === 1) drawKelp(ctx, d.x, sandTop + 8 * U, d.s * 1.05, t, d.x * 0.01);
  drawKelp(ctx, W * 0.07, sandTop + 8 * U, 0.85, t, 1.3);
  drawKelp(ctx, W * 0.94, sandTop + 8 * U, 0.95, t, 2.7);
  // drifting marine snow
  if (snow.length === 0) for (let i = 0; i < 46; i++) snow.push({ x: Math.random(), y: Math.random(), r: rand(0.6, 2.0), s: rand(0.2, 0.6), ph: rand(0, TAU), a: rand(0.15, 0.45) });
  ctx.save();
  for (const p of snow) {
    const px = (p.x * W + Math.sin(t * 0.3 + p.ph) * 14 * U + t * 4 * p.s * U) % (W + 10);
    const py = (p.y * H + t * 9 * p.s * U) % (H + 10);
    ctx.fillStyle = 'rgba(225, 232, 225, ' + p.a + ')';
    ctx.beginPath(); ctx.arc(px, py, p.r * U, 0, TAU); ctx.fill();
  }
  ctx.restore();
}

// ---------- realistic art (v2) ----------
// Art specs. Coordinates: x 0 = tail-base/peduncle end region, 1 = snout tip (fraction of standard length).
// Profile arrays: [x, halfHeight] from tail base to snout.
const ART = {
  plankton:  { kind: 'plankton' },
  fry:       { prof: [[0.20, 0.035], [0.35, 0.09], [0.55, 0.13], [0.75, 0.12], [0.90, 0.08], [1.0, 0.02]],
               back: '#8f9a78', side: '#cfd3b4', belly: '#eef0e0', fin: 'rgba(200,205,170,0.55)', tail: 'round', tailLen: 0.17,
               dorsal: [[0.45, 0.62, 0.09]], pec: [0.76, 0.10], eye: [0.87, -0.03, 0.036], translucent: true, marks: 'fry' },
  anchovy:   { prof: [[0.14, 0.025], [0.30, 0.06], [0.50, 0.085], [0.70, 0.085], [0.86, 0.065], [0.95, 0.04], [1.0, 0.012]],
               back: '#3d5f55', side: '#b9c9c6', belly: '#eef2ee', fin: 'rgba(170,190,185,0.7)', tail: 'fork', tailLen: 0.15,
               dorsal: [[0.46, 0.60, 0.07]], anal: [[0.25, 0.38, 0.045]], pec: [0.80, 0.07], pelvic: [0.55, 0.04],
               eye: [0.90, -0.02, 0.03], marks: 'silverstripe', jaw: 'under' },
  herring:   { prof: [[0.16, 0.03], [0.32, 0.075], [0.52, 0.11], [0.72, 0.105], [0.88, 0.07], [1.0, 0.015]],
               back: '#2f4f6b', side: '#a9bcc9', belly: '#eef3f5', fin: 'rgba(150,170,185,0.75)', tail: 'fork', tailLen: 0.17,
               dorsal: [[0.46, 0.60, 0.085]], anal: [[0.22, 0.36, 0.05]], pec: [0.80, 0.08], pelvic: [0.52, 0.05],
               eye: [0.90, -0.025, 0.03], marks: 'herring' },
  perch:     { prof: [[0.18, 0.04], [0.32, 0.11], [0.50, 0.17], [0.68, 0.165], [0.84, 0.12], [0.95, 0.06], [1.0, 0.02]],
               back: '#6d7a55', side: '#c3c6a4', belly: '#ece9d2', fin: 'rgba(196,170,90,0.8)', tail: 'emarginate', tailLen: 0.17,
               dorsal: [[0.40, 0.78, 0.12, 'spiny'], [0.22, 0.40, 0.09]], anal: [[0.22, 0.38, 0.08]], pec: [0.74, 0.11], pelvic: [0.62, 0.08],
               eye: [0.87, -0.05, 0.034], marks: 'perchbars' },
  clownfish: { prof: [[0.20, 0.05], [0.34, 0.13], [0.52, 0.19], [0.70, 0.185], [0.86, 0.13], [0.96, 0.07], [1.0, 0.025]],
               back: '#c85a14', side: '#e8761f', belly: '#f09a4a', fin: 'rgba(226,120,40,0.9)', tail: 'round', tailLen: 0.17,
               dorsal: [[0.36, 0.80, 0.10, 'spiny'], [0.22, 0.37, 0.09]], anal: [[0.24, 0.38, 0.08]], pec: [0.72, 0.12], pelvic: [0.62, 0.08],
               eye: [0.87, -0.06, 0.032], marks: 'clown', finEdge: '#2a1a10' },
  rockfish:  { prof: [[0.20, 0.05], [0.34, 0.13], [0.52, 0.19], [0.70, 0.19], [0.84, 0.15], [0.94, 0.09], [1.0, 0.03]],
               back: '#7a3a22', side: '#b5603a', belly: '#e2b08a', fin: 'rgba(170,90,55,0.85)', tail: 'truncate', tailLen: 0.17,
               dorsal: [[0.34, 0.82, 0.14, 'spiny'], [0.21, 0.35, 0.10]], anal: [[0.23, 0.37, 0.09, 'spiny']], pec: [0.70, 0.15], pelvic: [0.60, 0.09],
               eye: [0.86, -0.06, 0.036], marks: 'mottle', bigMouth: true },
  salmon:    { prof: [[0.15, 0.03], [0.30, 0.075], [0.50, 0.12], [0.70, 0.12], [0.86, 0.085], [0.96, 0.045], [1.0, 0.012]],
               back: '#2f4654', side: '#b4c2c8', belly: '#eef2f3', fin: 'rgba(110,130,140,0.8)', tail: 'emarginate', tailLen: 0.17,
               dorsal: [[0.46, 0.60, 0.10]], adipose: [0.25, 0.035], anal: [[0.20, 0.34, 0.07]], pec: [0.80, 0.09], pelvic: [0.50, 0.06],
               eye: [0.90, -0.03, 0.026], marks: 'salmon' },
  greenling: { prof: [[0.16, 0.035], [0.32, 0.09], [0.52, 0.125], [0.70, 0.125], [0.86, 0.095], [0.96, 0.05], [1.0, 0.015]],
               back: '#4f5a36', side: '#7f8450', belly: '#c9c59a', fin: 'rgba(120,120,70,0.8)', tail: 'truncate', tailLen: 0.16,
               dorsal: [[0.20, 0.84, 0.09, 'spiny']], anal: [[0.20, 0.40, 0.06]], pec: [0.74, 0.12], pelvic: [0.62, 0.07],
               eye: [0.89, -0.035, 0.028], marks: 'greenling' },
  lingcod:   { prof: [[0.15, 0.035], [0.30, 0.08], [0.50, 0.115], [0.68, 0.125], [0.82, 0.12], [0.93, 0.085], [1.0, 0.03]],
               back: '#4a4434', side: '#7a7058', belly: '#bdb296', fin: 'rgba(100,92,70,0.85)', tail: 'round', tailLen: 0.15,
               dorsal: [[0.46, 0.84, 0.09, 'spiny'], [0.18, 0.46, 0.08]], anal: [[0.18, 0.38, 0.06]], pec: [0.70, 0.12], pelvic: [0.58, 0.07],
               eye: [0.88, -0.05, 0.026], marks: 'blotch', bigMouth: true },
  halibut:   { kind: 'flat' },
  tuna:      { prof: [[0.12, 0.02], [0.28, 0.07], [0.48, 0.14], [0.68, 0.14], [0.84, 0.10], [0.95, 0.05], [1.0, 0.01]],
               back: '#16304f', side: '#5d7f9c', belly: '#dfe5e6', fin: 'rgba(70,90,110,0.85)', tail: 'lunate', tailLen: 0.2,
               dorsal: [[0.52, 0.70, 0.12], [0.36, 0.45, 0.05]], finlets: true, anal: [[0.34, 0.44, 0.05]], pec: [0.72, 0.14], pelvic: [0.62, 0.05],
               eye: [0.90, -0.03, 0.026], marks: 'tuna' },
  snapper:   { prof: [[0.18, 0.045], [0.32, 0.12], [0.50, 0.18], [0.68, 0.175], [0.84, 0.13], [0.94, 0.075], [1.0, 0.02]],
               back: '#9c3a3a', side: '#c9605a', belly: '#ecc3b0', fin: 'rgba(190,80,75,0.85)', tail: 'emarginate', tailLen: 0.17,
               dorsal: [[0.34, 0.80, 0.12, 'spiny'], [0.21, 0.35, 0.09]], anal: [[0.22, 0.37, 0.08]], pec: [0.72, 0.12], pelvic: [0.60, 0.08],
               eye: [0.86, -0.055, 0.032], marks: 'snapper' },
  puffer:    { kind: 'puffer' },
  dogfish:   { kind: 'shark', prof: [[0.16, 0.025], [0.32, 0.06], [0.52, 0.085], [0.70, 0.085], [0.86, 0.06], [0.95, 0.035], [1.0, 0.012]],
               back: '#6b6f6a', side: '#8d908a', belly: '#d9d8cf', fin: '#7c807a', tail: 'hetero', tailLen: 0.2,
               dorsal: [[0.50, 0.64, 0.09, 'spine'], [0.24, 0.34, 0.065, 'spine']], pec: [0.70, 0.12], pelvic: [0.40, 0.05],
               eye: [0.90, -0.02, 0.02], marks: 'dogfish', snout: 'round' },
  barracuda: { prof: [[0.14, 0.025], [0.30, 0.055], [0.50, 0.075], [0.70, 0.075], [0.86, 0.055], [0.95, 0.035], [1.0, 0.006]],
               back: '#3e5560', side: '#a7b6bb', belly: '#e8eceb', fin: 'rgba(80,100,110,0.85)', tail: 'fork', tailLen: 0.16, tailDark: true,
               dorsal: [[0.52, 0.62, 0.08], [0.22, 0.30, 0.06]], anal: [[0.20, 0.30, 0.055]], pec: [0.74, 0.07], pelvic: [0.52, 0.045],
               eye: [0.88, -0.02, 0.022], marks: 'cuda', jaw: 'under', teeth: true },
  grouper:   { prof: [[0.20, 0.06], [0.34, 0.14], [0.52, 0.20], [0.68, 0.20], [0.82, 0.17], [0.93, 0.11], [1.0, 0.035]],
               back: '#5e3d26', side: '#8a5c38', belly: '#c9a27a', fin: 'rgba(120,80,50,0.9)', tail: 'round', tailLen: 0.17,
               dorsal: [[0.30, 0.82, 0.11, 'spiny'], [0.18, 0.32, 0.10]], anal: [[0.22, 0.36, 0.08]], pec: [0.66, 0.15], pelvic: [0.56, 0.08],
               eye: [0.84, -0.08, 0.026], marks: 'grouper', bigMouth: true, jaw: 'under' },
  shark:     { kind: 'shark', prof: [[0.15, 0.025], [0.30, 0.065], [0.50, 0.11], [0.68, 0.11], [0.84, 0.08], [0.94, 0.045], [1.0, 0.01]],
               back: '#4a5c6b', side: '#74889a', belly: '#e6e9ea', fin: '#566878', tail: 'hetero', tailLen: 0.24,
               dorsal: [[0.46, 0.64, 0.17], [0.22, 0.29, 0.04]], anal: [[0.21, 0.28, 0.035]], pec: [0.66, 0.2], pelvic: [0.38, 0.06],
               eye: [0.89, -0.025, 0.018], marks: 'shark' },
  bigshark:  { kind: 'shark', prof: [[0.16, 0.03], [0.32, 0.08], [0.50, 0.135], [0.68, 0.135], [0.82, 0.105], [0.93, 0.06], [1.0, 0.015]],
               back: '#4b5258', side: '#767d82', belly: '#eceeed', fin: '#565d63', tail: 'hetero', tailLen: 0.24,
               dorsal: [[0.46, 0.64, 0.17], [0.22, 0.29, 0.04]], anal: [[0.21, 0.28, 0.035]], pec: [0.66, 0.2], pelvic: [0.38, 0.06],
               eye: [0.88, -0.03, 0.016], marks: 'white', snout: 'cone' },
  player:    { prof: [[0.17, 0.04], [0.32, 0.11], [0.50, 0.16], [0.68, 0.16], [0.84, 0.12], [0.95, 0.065], [1.0, 0.02]],
               back: '#8a4a1c', side: '#d08a3a', belly: '#f1d7a8', fin: 'rgba(214,140,60,0.9)', tail: 'emarginate', tailLen: 0.18,
               dorsal: [[0.36, 0.80, 0.12, 'spiny'], [0.21, 0.37, 0.09]], anal: [[0.22, 0.37, 0.08]], pec: [0.72, 0.13], pelvic: [0.60, 0.08],
               eye: [0.87, -0.05, 0.032], marks: 'player', glow: true }
};
for (const k in SPECIES) SPECIES[k].art = ART[k];
PLAYER.art = ART.player;

function hexRGB(hex) { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function rgbaHex(hex, a) { const c = hexRGB(hex); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }

// deterministic pseudo-random for markings
function hrand(i) { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

function profAt(prof, x) {
  if (x <= prof[0][0]) return prof[0][1];
  for (let i = 1; i < prof.length; i++) {
    if (x <= prof[i][0]) {
      const a = prof[i - 1], b = prof[i];
      const t = (x - a[0]) / (b[0] - a[0]);
      const s = t * t * (3 - 2 * t);
      return lerp(a[1], b[1], s);
    }
  }
  return prof[prof.length - 1][1];
}

// Build body outline points for a fish. Returns {top:[], bot:[], X(x), Y(x), tailX}
function bodyGeom(a, L, phase, amp) {
  const x0 = a.prof[0][0];
  const X = x => (x - 0.56) * L;
  const wave = x => {
    const t = clamp((0.85 - x) / 0.85, 0, 1);
    return Math.sin(phase - (1 - x) * 5.0) * amp * L * Math.pow(t, 1.8);
  };
  const Y = x => wave(x);
  return { X, Y, x0 };
}

function traceBody(c, a, g, L, bellyScale) {
  const N = 26;
  const x0 = g.x0;
  const top = [], bot = [];
  for (let i = 0; i <= N; i++) {
    const x = x0 + (1 - x0) * (i / N);
    const h = profAt(a.prof, x) * L;
    const px = g.X(x), py = g.Y(x);
    top.push([px, py - h]);
    bot.push([px, py + h * (bellyScale || 1)]);
  }
  c.beginPath();
  c.moveTo(top[N][0], top[N][1]);
  for (let i = N - 1; i >= 0; i--) c.lineTo(top[i][0], top[i][1]);
  for (let i = 0; i <= N; i++) c.lineTo(bot[i][0], bot[i][1]);
  c.closePath();
}

function finShape(c, g, L, a, span, kind, side, color, phase) {
  // span: [xStart, xEnd, height, type]; side -1 dorsal (up), +1 ventral
  const [xs, xe, hgt, type] = span;
  const flutter = Math.sin(phase * 0.7 + xs * 3) * 0.08;
  c.fillStyle = color;
  c.beginPath();
  const pts = [];
  const n = 8;
  for (let i = 0; i <= n; i++) pts.push(xs + (xe - xs) * i / n);
  // base along body
  const base = pts.map(x => [g.X(x), g.Y(x) + side * profAt(a.prof, x) * L * 0.92]);
  c.moveTo(base[0][0], base[0][1]);
  for (const p of base) c.lineTo(p[0], p[1]);
  if (type === 'spiny') {
    const spikes = 7;
    for (let i = spikes; i >= 0; i--) {
      const x = xs + (xe - xs) * i / spikes;
      const f = i / spikes;
      const hh = hgt * (0.75 + 0.25 * Math.sin(f * Math.PI)) * L;
      const bx = g.X(x), by = g.Y(x) + side * profAt(a.prof, x) * L * 0.9;
      c.lineTo(bx - L * 0.012, by + side * hh);
      const xm = xs + (xe - xs) * (i - 0.5) / spikes;
      if (i > 0) c.lineTo(g.X(xm), g.Y(xm) + side * profAt(a.prof, xm) * L * 0.9 + side * hh * 0.55);
    }
  } else {
    // soft fin swept backward
    const outer = [];
    for (let i = n; i >= 0; i--) {
      const x = pts[i];
      const f = i / n; // 0 at rear, 1 at front
      let hh = Math.sin(Math.pow(f, 0.8) * Math.PI * 0.9 + 0.1) * hgt;
      if (kind === 'shark' && side < 0) hh = Math.pow(f, 1.3) * hgt * 1.25;
      const sweep = (1 - f) * hgt * 0.9;
      outer.push([g.X(x) - sweep * L + flutter * L, g.Y(x) + side * (profAt(a.prof, x) * 0.9 + hh) * L]);
    }
    for (let i = 0; i < outer.length; i++) {
      const p = outer[i];
      if (i === 0) c.lineTo(p[0], p[1]);
      else { const q = outer[i - 1]; c.quadraticCurveTo(q[0], q[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2); }
    }
  }
  c.closePath();
  c.fill();
  // rays
  c.strokeStyle = 'rgba(20,30,35,0.18)'; c.lineWidth = Math.max(0.5, L * 0.006);
  c.beginPath();
  for (let i = 1; i < 6; i++) {
    const x = xs + (xe - xs) * i / 6;
    const bx = g.X(x), by = g.Y(x) + side * profAt(a.prof, x) * L * 0.9;
    c.moveTo(bx, by); c.lineTo(bx - hgt * L * 0.6, by + side * hgt * L * 0.75);
  }
  c.stroke();
  if (type === 'spine') {
    const x = xe;
    c.strokeStyle = '#d8d4c8'; c.lineWidth = Math.max(1, L * 0.012);
    c.beginPath(); c.moveTo(g.X(x), g.Y(x) + side * profAt(a.prof, x) * L * 0.9); c.lineTo(g.X(x) - hgt * L * 0.25, g.Y(x) + side * (profAt(a.prof, x) + hgt * 0.95) * L); c.stroke();
  }
}

function drawTail(c, a, g, L, phase) {
  const x0 = g.x0;
  const bx = g.X(x0), by = g.Y(x0);
  const wag = Math.sin(phase - 4.6) * 0.28;
  const tl = a.tailLen * L;
  const ph = profAt(a.prof, x0) * L;
  c.save();
  c.translate(bx, by);
  c.rotate(wag);
  c.fillStyle = a.fin;
  if (a.tailDark) c.fillStyle = '#2f3d45';
  c.beginPath();
  switch (a.tail) {
    case 'fork':
      c.moveTo(L * 0.02, -ph);
      c.quadraticCurveTo(-tl * 0.6, -tl * 0.35, -tl, -tl * 0.62);
      c.quadraticCurveTo(-tl * 0.72, -tl * 0.12, -tl * 0.55, 0);
      c.quadraticCurveTo(-tl * 0.72, tl * 0.12, -tl, tl * 0.62);
      c.quadraticCurveTo(-tl * 0.6, tl * 0.35, L * 0.02, ph);
      break;
    case 'lunate':
      c.moveTo(L * 0.02, -ph);
      c.quadraticCurveTo(-tl * 0.35, -tl * 0.5, -tl * 0.55, -tl * 0.95);
      c.quadraticCurveTo(-tl * 0.5, -tl * 0.3, -tl * 0.38, 0);
      c.quadraticCurveTo(-tl * 0.5, tl * 0.3, -tl * 0.55, tl * 0.95);
      c.quadraticCurveTo(-tl * 0.35, tl * 0.5, L * 0.02, ph);
      break;
    case 'emarginate':
      c.moveTo(L * 0.02, -ph);
      c.quadraticCurveTo(-tl * 0.6, -tl * 0.45, -tl, -tl * 0.62);
      c.quadraticCurveTo(-tl * 0.8, 0, -tl * 0.86, 0);
      c.quadraticCurveTo(-tl * 0.8, 0, -tl, tl * 0.62);
      c.quadraticCurveTo(-tl * 0.6, tl * 0.45, L * 0.02, ph);
      break;
    case 'truncate':
      c.moveTo(L * 0.02, -ph);
      c.quadraticCurveTo(-tl * 0.5, -tl * 0.55, -tl * 0.95, -tl * 0.55);
      c.quadraticCurveTo(-tl * 1.02, 0, -tl * 0.95, tl * 0.55);
      c.quadraticCurveTo(-tl * 0.5, tl * 0.55, L * 0.02, ph);
      break;
    case 'hetero': {
      // upper lobe long, lower lobe shorter
      c.moveTo(L * 0.03, -ph);
      c.quadraticCurveTo(-tl * 0.45, -tl * 0.55, -tl * 1.05, -tl * 0.95);
      c.quadraticCurveTo(-tl * 0.7, -tl * 0.35, -tl * 0.5, -tl * 0.02);
      c.quadraticCurveTo(-tl * 0.62, tl * 0.2, -tl * 0.62, tl * 0.48);
      c.quadraticCurveTo(-tl * 0.35, tl * 0.25, L * 0.03, ph);
      break;
    }
    default: // round
      c.moveTo(L * 0.02, -ph);
      c.quadraticCurveTo(-tl * 0.6, -tl * 0.62, -tl, -tl * 0.3);
      c.quadraticCurveTo(-tl * 1.12, 0, -tl, tl * 0.3);
      c.quadraticCurveTo(-tl * 0.6, tl * 0.62, L * 0.02, ph);
  }
  c.closePath();
  c.fill();
  // tail rays
  c.strokeStyle = 'rgba(20,30,35,0.2)'; c.lineWidth = Math.max(0.5, L * 0.006);
  c.beginPath();
  for (let i = -2; i <= 2; i++) { c.moveTo(0, i * ph * 0.3); c.lineTo(-tl * 0.85, i * tl * (a.tail === 'lunate' ? 0.32 : 0.22)); }
  c.stroke();
  if (a.kind === 'shark') {
    // slight darker edge on upper lobe tip
    c.fillStyle = 'rgba(0,0,0,0.08)';
  }
  c.restore();
}

function pairedFin(c, g, L, a, pos, len, side, color, phase, sweep) {
  if (!pos) return;
  const [x, l] = pos;
  const bx = g.X(x), by = g.Y(x) + side * profAt(a.prof, x) * L * 0.45;
  const flap = Math.sin(phase * 1.2) * 0.18;
  c.save();
  c.translate(bx, by);
  c.rotate(side * ((sweep || 0.55) + flap) + (side < 0 ? 0 : 0));
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(0, 0);
  c.quadraticCurveTo(-len * L * 0.5, side * len * L * 0.25, -len * L, side * len * L * 0.35);
  c.quadraticCurveTo(-len * L * 0.6, side * len * L * 0.02, -len * L * 0.1, -side * len * L * 0.12);
  c.closePath();
  c.fill();
  c.restore();
}

function realisticEye(c, x, y, r, blink, dark) {
  if (blink) {
    c.strokeStyle = 'rgba(20,25,30,0.8)'; c.lineWidth = Math.max(0.8, r * 0.3);
    c.beginPath(); c.moveTo(x - r, y); c.quadraticCurveTo(x, y + r * 0.5, x + r, y); c.stroke();
    return;
  }
  // iris
  const g = c.createRadialGradient(x - r * 0.2, y - r * 0.2, r * 0.1, x, y, r);
  g.addColorStop(0, dark ? '#8c8a70' : '#d9c27a');
  g.addColorStop(0.7, dark ? '#4d4f45' : '#9a8040');
  g.addColorStop(1, '#2a2a26');
  c.fillStyle = g;
  c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
  c.fillStyle = '#07090b';
  c.beginPath(); c.arc(x, y, r * 0.55, 0, TAU); c.fill();
  c.strokeStyle = 'rgba(15,20,25,0.55)'; c.lineWidth = Math.max(0.6, r * 0.14);
  c.beginPath(); c.arc(x, y, r, 0, TAU); c.stroke();
  c.fillStyle = 'rgba(255,255,255,0.85)';
  c.beginPath(); c.arc(x - r * 0.3, y - r * 0.32, r * 0.2, 0, TAU); c.fill();
}

function drawMarkings(c, a, g, L, sp) {
  const m = a.marks;
  const x0 = g.x0;
  if (m === 'silverstripe') {
    c.fillStyle = 'rgba(235,242,242,0.75)';
    c.beginPath();
    for (let i = 0; i <= 12; i++) { const x = 0.25 + 0.65 * i / 12; c.lineTo(g.X(x), g.Y(x) + profAt(a.prof, x) * L * 0.05); }
    for (let i = 12; i >= 0; i--) { const x = 0.25 + 0.65 * i / 12; c.lineTo(g.X(x), g.Y(x) + profAt(a.prof, x) * L * 0.42); }
    c.closePath(); c.fill();
  } else if (m === 'herring') {
    c.fillStyle = 'rgba(120,160,180,0.25)';
    c.beginPath();
    for (let i = 0; i <= 12; i++) { const x = 0.2 + 0.7 * i / 12; c.lineTo(g.X(x), g.Y(x) - profAt(a.prof, x) * L * 0.1); }
    for (let i = 12; i >= 0; i--) { const x = 0.2 + 0.7 * i / 12; c.lineTo(g.X(x), g.Y(x) + profAt(a.prof, x) * L * 0.25); }
    c.closePath(); c.fill();
  } else if (m === 'perchbars') {
    c.fillStyle = 'rgba(60,62,40,0.38)';
    for (let k = 0; k < 7; k++) {
      const x = 0.28 + k * 0.085;
      const h = profAt(a.prof, x) * L;
      c.beginPath();
      c.moveTo(g.X(x) - L * 0.018, g.Y(x) - h);
      c.lineTo(g.X(x) + L * 0.018, g.Y(x) - h);
      c.lineTo(g.X(x) + L * 0.012, g.Y(x) + h * 0.55);
      c.lineTo(g.X(x) - L * 0.022, g.Y(x) + h * 0.55);
      c.closePath(); c.fill();
    }
    c.fillStyle = 'rgba(210,180,70,0.35)';
    c.fillRect(g.X(0.2), g.Y(0.5), L * 0.6, L * 0.02);
  } else if (m === 'clown') {
    const bands = [[0.80, 0.07], [0.55, 0.09], [0.27, 0.06]];
    for (const [x, w] of bands) {
      const h = profAt(a.prof, x) * L;
      c.fillStyle = '#1d140e';
      c.beginPath();
      c.moveTo(g.X(x + w * 0.7), g.Y(x) - h * 1.1); c.quadraticCurveTo(g.X(x + w * 1.1), g.Y(x), g.X(x + w * 0.7), g.Y(x) + h * 1.1);
      c.lineTo(g.X(x - w * 0.7), g.Y(x) + h * 1.1); c.quadraticCurveTo(g.X(x - w * 1.1), g.Y(x), g.X(x - w * 0.7), g.Y(x) - h * 1.1);
      c.closePath(); c.fill();
      c.fillStyle = '#f4f1e8';
      c.beginPath();
      c.moveTo(g.X(x + w * 0.45), g.Y(x) - h * 1.1); c.quadraticCurveTo(g.X(x + w * 0.8), g.Y(x), g.X(x + w * 0.45), g.Y(x) + h * 1.1);
      c.lineTo(g.X(x - w * 0.45), g.Y(x) + h * 1.1); c.quadraticCurveTo(g.X(x - w * 0.8), g.Y(x), g.X(x - w * 0.45), g.Y(x) - h * 1.1);
      c.closePath(); c.fill();
    }
  } else if (m === 'mottle' || m === 'blotch' || m === 'grouper') {
    const n = m === 'blotch' ? 16 : 26;
    for (let i = 0; i < n; i++) {
      const x = x0 + 0.05 + hrand(i * 3 + 1) * (0.9 - x0);
      const h = profAt(a.prof, x) * L;
      const y = g.Y(x) + (hrand(i * 3 + 2) * 1.6 - 0.9) * h;
      const r = L * (m === 'blotch' ? 0.025 + hrand(i) * 0.035 : 0.012 + hrand(i) * 0.022);
      c.fillStyle = m === 'grouper' ? 'rgba(60,32,16,' + (0.35 + hrand(i + 9) * 0.3) + ')' : m === 'blotch' ? 'rgba(40,36,24,' + (0.35 + hrand(i + 5) * 0.3) + ')' : (i % 3 ? 'rgba(70,30,15,0.38)' : 'rgba(235,200,160,0.35)');
      c.beginPath();
      c.ellipse(g.X(x), y, r * (m === 'blotch' ? 1.6 : 1.2), r, hrand(i + 3) * 3, 0, TAU);
      c.fill();
    }
    if (m === 'blotch') {
      // pale blotches too
      for (let i = 0; i < 8; i++) {
        const x = 0.25 + hrand(i + 40) * 0.6;
        c.fillStyle = 'rgba(200,190,160,0.28)';
        c.beginPath(); c.ellipse(g.X(x), g.Y(x) + (hrand(i + 50) - 0.5) * L * 0.12, L * 0.035, L * 0.02, 0, 0, TAU); c.fill();
      }
    }
  } else if (m === 'salmon') {
    // dark spotted back and tail
    c.fillStyle = 'rgba(20,28,34,0.7)';
    for (let i = 0; i < 22; i++) {
      const x = 0.22 + hrand(i * 2) * 0.68;
      const h = profAt(a.prof, x) * L;
      const y = g.Y(x) - h * (0.35 + hrand(i * 2 + 1) * 0.6);
      c.beginPath(); c.ellipse(g.X(x), y, L * 0.009, L * 0.007, 0, 0, TAU); c.fill();
    }
  } else if (m === 'greenling') {
    for (let i = 0; i < 30; i++) {
      const x = 0.2 + hrand(i * 2) * 0.72;
      const h = profAt(a.prof, x) * L;
      const y = g.Y(x) + (hrand(i * 2 + 1) * 1.5 - 0.8) * h;
      c.fillStyle = i % 2 ? 'rgba(70,50,30,0.4)' : 'rgba(90,130,150,0.45)';
      c.beginPath(); c.arc(g.X(x), y, L * (0.008 + hrand(i) * 0.008), 0, TAU); c.fill();
    }
  } else if (m === 'tuna') {
    // metallic sheen band
    c.fillStyle = 'rgba(200,220,230,0.22)';
    c.beginPath();
    for (let i = 0; i <= 12; i++) { const x = 0.18 + 0.72 * i / 12; c.lineTo(g.X(x), g.Y(x) - profAt(a.prof, x) * L * 0.05); }
    for (let i = 12; i >= 0; i--) { const x = 0.18 + 0.72 * i / 12; c.lineTo(g.X(x), g.Y(x) + profAt(a.prof, x) * L * 0.25); }
    c.closePath(); c.fill();
    // yellow finlets
    c.fillStyle = '#d8b23a';
    for (let i = 0; i < 7; i++) {
      const x = 0.15 + i * 0.03;
      const h = profAt(a.prof, x) * L;
      c.beginPath(); c.moveTo(g.X(x), g.Y(x) - h * 0.9); c.lineTo(g.X(x) - L * 0.02, g.Y(x) - h - L * 0.025); c.lineTo(g.X(x) - L * 0.03, g.Y(x) - h * 0.9); c.fill();
      c.beginPath(); c.moveTo(g.X(x), g.Y(x) + h * 0.9); c.lineTo(g.X(x) - L * 0.02, g.Y(x) + h + L * 0.025); c.lineTo(g.X(x) - L * 0.03, g.Y(x) + h * 0.9); c.fill();
    }
    // yellow dorsal tint
  } else if (m === 'snapper') {
    c.strokeStyle = 'rgba(240,200,120,0.18)'; c.lineWidth = Math.max(0.5, L * 0.006);
    for (let k = 0; k < 5; k++) {
      c.beginPath();
      for (let i = 0; i <= 10; i++) { const x = 0.25 + 0.6 * i / 10; const y = g.Y(x) + (k - 2) * profAt(a.prof, x) * L * 0.3; if (i === 0) c.moveTo(g.X(x), y); else c.lineTo(g.X(x), y); }
      c.stroke();
    }
  } else if (m === 'cuda') {
    c.fillStyle = 'rgba(40,55,62,0.35)';
    for (let k = 0; k < 9; k++) {
      const x = 0.22 + k * 0.07;
      const h = profAt(a.prof, x) * L;
      c.beginPath();
      c.moveTo(g.X(x), g.Y(x) - h);
      c.lineTo(g.X(x) + L * 0.02, g.Y(x) - h);
      c.lineTo(g.X(x) - L * 0.01, g.Y(x) + h * 0.2);
      c.lineTo(g.X(x) - L * 0.03, g.Y(x) + h * 0.2);
      c.closePath(); c.fill();
    }
    // dark blotches along side
    c.fillStyle = 'rgba(35,45,50,0.4)';
    for (let k = 0; k < 6; k++) { const x = 0.28 + k * 0.1; c.beginPath(); c.ellipse(g.X(x), g.Y(x) + L * 0.005, L * 0.014, L * 0.01, 0, 0, TAU); c.fill(); }
  } else if (m === 'dogfish') {
    c.fillStyle = 'rgba(235,235,225,0.7)';
    for (let i = 0; i < 12; i++) {
      const x = 0.3 + hrand(i * 2) * 0.55;
      const h = profAt(a.prof, x) * L;
      const y = g.Y(x) - h * hrand(i * 2 + 1) * 0.7;
      c.beginPath(); c.arc(g.X(x), y, L * 0.007, 0, TAU); c.fill();
    }
  } else if (m === 'player') {
    // faint darker mottling and a pale lateral line, like a copper rockfish / kelp-toned fish
    for (let i = 0; i < 14; i++) {
      const x = 0.25 + hrand(i * 2) * 0.62;
      const h = profAt(a.prof, x) * L;
      const y = g.Y(x) - h * hrand(i * 2 + 1) * 0.8;
      c.fillStyle = 'rgba(110,55,20,0.28)';
      c.beginPath(); c.ellipse(g.X(x), y, L * 0.025, L * 0.014, 0, 0, TAU); c.fill();
    }
  } else if (m === 'fry') {
    c.fillStyle = 'rgba(255,255,255,0.25)';
    c.beginPath(); c.ellipse(g.X(0.6), g.Y(0.6), L * 0.18, L * 0.04, 0, 0, TAU); c.fill();
  }
}

function drawRealisticFish(c, sp, L, o) {
  const a = sp.art;
  const phase = o.tail || 0;
  if (a.kind === 'plankton') return drawPlankton(c, L, phase);
  if (a.kind === 'flat') return drawHalibut(c, L, phase, o);
  if (a.kind === 'puffer') return drawPuffer(c, L, phase, o);
  const amp = a.kind === 'shark' ? 0.018 : 0.03;
  const g = bodyGeom(a, L, phase, amp);
  c.save();
  c.lineJoin = 'round';

  if (a.glow) {
    c.save();
    const gg = c.createRadialGradient(0, 0, L * 0.2, 0, 0, L * 0.62);
    gg.addColorStop(0, 'rgba(255, 214, 140, 0.30)');
    gg.addColorStop(1, 'rgba(255, 214, 140, 0)');
    c.fillStyle = gg;
    c.beginPath(); c.ellipse(0, 0, L * 0.66, L * 0.42, 0, 0, TAU); c.fill();
    c.restore();
  }

  // tail behind body
  drawTail(c, a, g, L, phase);
  // far-side pectoral hint skipped
  // dorsal / anal fins
  if (a.dorsal) for (const d of a.dorsal) finShape(c, g, L, a, d, a.kind, -1, a.fin, phase);
  if (a.anal) for (const d of a.anal) finShape(c, g, L, a, d, a.kind, 1, a.fin, phase);
  if (a.adipose) {
    const [x, h] = a.adipose;
    c.fillStyle = a.fin;
    c.beginPath();
    c.moveTo(g.X(x + 0.05), g.Y(x) - profAt(a.prof, x) * L * 0.9);
    c.quadraticCurveTo(g.X(x), g.Y(x) - (profAt(a.prof, x) + h * 1.6) * L, g.X(x - 0.03), g.Y(x) - profAt(a.prof, x) * L * 0.9);
    c.closePath(); c.fill();
  }
  // pelvic fin (ventral), slightly behind
  pairedFin(c, g, L, a, a.pelvic, a.pelvic ? a.pelvic[1] * 1.6 : 0, 1, a.fin, phase * 0.8, 0.7);

  // body
  traceBody(c, a, g, L);
  const topY = -profAt(a.prof, 0.55) * L * 1.05, botY = profAt(a.prof, 0.55) * L * 1.05;
  const bg = c.createLinearGradient(0, topY, 0, botY);
  bg.addColorStop(0, a.back);
  bg.addColorStop(0.38, a.side);
  bg.addColorStop(0.72, a.side);
  bg.addColorStop(1, a.belly);
  c.fillStyle = bg;
  if (a.translucent) c.globalAlpha = 0.88;
  c.fill();
  c.globalAlpha = 1;

  // markings clipped
  c.save();
  traceBody(c, a, g, L);
  c.clip();
  drawMarkings(c, a, g, L, sp);
  // scale shimmer: subtle diagonal highlight lines
  if (L > 26) {
    c.strokeStyle = 'rgba(255,255,255,0.07)';
    c.lineWidth = Math.max(0.5, L * 0.005);
    c.beginPath();
    for (let k = 0; k < 9; k++) {
      const x = 0.25 + k * 0.07;
      c.moveTo(g.X(x), g.Y(x) - L * 0.2);
      c.quadraticCurveTo(g.X(x) - L * 0.03, g.Y(x), g.X(x), g.Y(x) + L * 0.2);
    }
    c.stroke();
  }
  // top light
  c.fillStyle = 'rgba(255,255,255,0.10)';
  c.beginPath(); c.ellipse(g.X(0.55), g.Y(0.55) - profAt(a.prof, 0.55) * L * 0.55, L * 0.22, L * 0.025, 0, 0, TAU); c.fill();
  // lateral line
  if (!a.translucent) {
    c.strokeStyle = 'rgba(20,30,35,0.18)'; c.lineWidth = Math.max(0.5, L * 0.006);
    c.beginPath();
    for (let i = 0; i <= 12; i++) { const x = g.x0 + 0.04 + (0.8 - g.x0) * i / 12; const y = g.Y(x) - profAt(a.prof, x) * L * 0.12; if (i === 0) c.moveTo(g.X(x), y); else c.lineTo(g.X(x), y); }
    c.stroke();
  }
  c.restore();

  // subtle edge
  traceBody(c, a, g, L);
  c.strokeStyle = rgbaHex(a.back, 0.55);
  c.lineWidth = Math.max(0.7, L * 0.009);
  c.stroke();
  if (a.glow) {
    traceBody(c, a, g, L);
    c.strokeStyle = 'rgba(255, 226, 170, 0.55)';
    c.lineWidth = Math.max(1, L * 0.014);
    c.stroke();
  }

  // gill cover
  if (!a.translucent) {
    const gx = a.kind === 'shark' ? 0.80 : 0.80;
    c.strokeStyle = 'rgba(20,28,32,0.35)'; c.lineWidth = Math.max(0.6, L * 0.008);
    if (a.kind === 'shark') {
      for (let i = 0; i < 5; i++) {
        const x = 0.70 + i * 0.022;
        const h = profAt(a.prof, x) * L;
        c.beginPath(); c.moveTo(g.X(x) + L * 0.008, g.Y(x) - h * 0.45); c.quadraticCurveTo(g.X(x) - L * 0.006, g.Y(x), g.X(x) + L * 0.008, g.Y(x) + h * 0.4); c.stroke();
      }
    } else {
      const x = 0.79;
      const h = profAt(a.prof, x) * L;
      c.beginPath(); c.moveTo(g.X(x + 0.03), g.Y(x) - h * 0.75); c.quadraticCurveTo(g.X(x - 0.035), g.Y(x) - h * 0.1, g.X(x + 0.01), g.Y(x) + h * 0.7); c.stroke();
    }
  }

  // pectoral fin on near side
  if (a.pec) {
    const [x, len] = a.pec;
    const bx = g.X(x), by = g.Y(x) + profAt(a.prof, x) * L * 0.15;
    const flap = Math.sin(phase * 1.3) * 0.15;
    c.save();
    c.translate(bx, by);
    c.rotate(0.35 + flap);
    c.fillStyle = a.kind === 'shark' ? a.fin : a.fin;
    c.beginPath();
    c.moveTo(0, 0);
    c.quadraticCurveTo(-len * L * 0.55, len * L * 0.12, -len * L * 1.05, len * L * 0.55);
    c.quadraticCurveTo(-len * L * 0.45, len * L * 0.42, -L * 0.01, len * L * 0.18);
    c.closePath();
    c.globalAlpha = 0.92;
    c.fill();
    c.globalAlpha = 1;
    c.restore();
  }

  // mouth
  const chomp = o.chomp || 0;
  const sharky = a.kind === 'shark';
  c.strokeStyle = 'rgba(25,25,25,0.6)'; c.lineWidth = Math.max(0.7, L * 0.009);
  if (sharky) {
    // underslung mouth on the belly side of the snout
    const x1 = 0.965, x0 = 0.80;
    const yb = x => g.Y(x) + profAt(a.prof, x) * L;
    if (chomp > 0.05) {
      const drop = (0.25 + 0.45 * chomp);
      c.fillStyle = '#4e2426';
      c.beginPath();
      c.moveTo(g.X(x0), yb(x0) - L * 0.012);
      c.quadraticCurveTo(g.X(0.89), yb(0.89) - L * 0.004, g.X(x1), yb(x1) - L * 0.012);
      c.quadraticCurveTo(g.X(0.89), yb(0.89) + L * 0.03 * drop * 2, g.X(x0), yb(x0) - L * 0.012);
      c.closePath(); c.fill();
      c.save(); c.clip();
      c.fillStyle = '#f2efe6';
      for (let i = 0; i < 5; i++) {
        const x = x0 + (x1 - x0) * (i + 0.5) / 5;
        c.beginPath(); c.moveTo(g.X(x) - L * 0.008, yb(x) - L * 0.012); c.lineTo(g.X(x), yb(x) + L * 0.012); c.lineTo(g.X(x) + L * 0.008, yb(x) - L * 0.012); c.closePath(); c.fill();
      }
      c.restore();
    } else {
      c.beginPath(); c.moveTo(g.X(x0), yb(x0) - L * 0.014); c.quadraticCurveTo(g.X(0.89), yb(0.89) - L * 0.002, g.X(x1), yb(x1) - L * 0.014); c.stroke();
    }
  } else {
    const my = g.Y(0.95) + profAt(a.prof, 0.95) * L * (a.jaw === 'under' ? 0.25 : 0.08);
    const hinge = a.bigMouth ? 0.83 : 0.90;
    if (chomp > 0.05) {
      const drop = L * (0.02 + 0.055 * chomp);
      const tipX = g.X(1.0), hx = g.X(hinge);
      c.fillStyle = '#4a1a1c';
      c.beginPath();
      c.moveTo(hx, my);
      c.lineTo(tipX, my - L * 0.006);
      c.lineTo(tipX - L * 0.012, my + drop * 0.7);
      c.quadraticCurveTo((hx + tipX) / 2, my + drop * 1.1, hx, my + drop * 0.35);
      c.closePath(); c.fill();
      if (a.teeth || a.bigMouth) {
        c.save(); c.clip();
        c.fillStyle = '#f2efe6';
        for (let i = 0; i < 4; i++) {
          const f = (i + 0.5) / 4;
          const tx = hx + (tipX - hx) * f;
          c.beginPath(); c.moveTo(tx - L * 0.007, my - L * 0.006); c.lineTo(tx, my + drop * 0.4); c.lineTo(tx + L * 0.007, my - L * 0.006); c.closePath(); c.fill();
        }
        c.restore();
      }
    } else {
      c.beginPath();
      if (a.jaw === 'under') { c.moveTo(g.X(hinge), my + L * 0.012); c.lineTo(g.X(1.0), my - L * 0.006); }
      else { c.moveTo(g.X(hinge), my); c.quadraticCurveTo(g.X(0.95), my + L * 0.014, g.X(1.0), my - L * 0.002); }
      c.stroke();
    }
  }

  // eye
  if (a.eye) {
    const [ex, ey, er] = a.eye;
    realisticEye(c, g.X(ex), g.Y(ex) + ey * L, er * L * 1.0, o.blink, a.kind === 'shark');
  }
  c.restore();
}

function drawPlankton(c, L, phase) {
  c.save();
  c.globalAlpha = 0.85;
  c.fillStyle = 'rgba(214, 196, 150, 0.75)';
  c.strokeStyle = 'rgba(120, 110, 80, 0.6)'; c.lineWidth = Math.max(0.5, L * 0.04);
  // krill-like body segments
  for (let i = 0; i < 4; i++) {
    const x = L * 0.25 - i * L * 0.16;
    const y = Math.sin(phase + i * 0.8) * L * 0.05;
    c.beginPath(); c.ellipse(x, y, L * 0.12, L * (0.11 - i * 0.015), 0, 0, TAU); c.fill();
  }
  c.beginPath(); c.ellipse(L * 0.36, 0, L * 0.14, L * 0.12, 0, 0, TAU); c.fill(); c.stroke();
  // tail fan
  c.beginPath(); c.moveTo(-L * 0.36, Math.sin(phase + 3) * L * 0.05); c.lineTo(-L * 0.55, -L * 0.12); c.lineTo(-L * 0.5, 0); c.lineTo(-L * 0.55, L * 0.12); c.closePath(); c.fill();
  // antennae
  c.beginPath(); c.moveTo(L * 0.46, -L * 0.04); c.quadraticCurveTo(L * 0.7, -L * 0.2, L * 0.85, -L * 0.28); c.stroke();
  c.beginPath(); c.moveTo(L * 0.46, L * 0.02); c.quadraticCurveTo(L * 0.7, L * 0.05, L * 0.9, L * 0.12); c.stroke();
  c.fillStyle = '#141414';
  c.beginPath(); c.arc(L * 0.40, -L * 0.03, L * 0.045, 0, TAU); c.fill();
  c.restore();
}

function drawHalibut(c, L, phase, o) {
  c.save();
  const wag = Math.sin(phase) * 0.06;
  c.rotate(wag);
  // fringing dorsal and anal fins
  c.fillStyle = 'rgba(120, 104, 72, 0.85)';
  c.beginPath();
  c.moveTo(L * 0.36, -L * 0.05);
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const x = L * 0.36 - t * L * 0.66;
    const y = -L * (0.10 + 0.13 * Math.sin(t * Math.PI)) + Math.sin(phase + t * 6) * L * 0.012;
    c.lineTo(x, y);
  }
  c.lineTo(-L * 0.30, -L * 0.04);
  c.closePath(); c.fill();
  c.beginPath();
  c.moveTo(L * 0.22, L * 0.08);
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const x = L * 0.22 - t * L * 0.52;
    const y = L * (0.12 + 0.12 * Math.sin(t * Math.PI)) + Math.sin(phase + t * 6) * L * 0.012;
    c.lineTo(x, y);
  }
  c.lineTo(-L * 0.30, L * 0.05);
  c.closePath(); c.fill();
  // tail (rounded / slightly double emarginate)
  c.fillStyle = 'rgba(112, 96, 66, 0.9)';
  c.beginPath();
  c.moveTo(-L * 0.28, -L * 0.06);
  c.lineTo(-L * 0.46, -L * 0.13);
  c.quadraticCurveTo(-L * 0.42, 0, -L * 0.47, L * 0.12);
  c.lineTo(-L * 0.28, L * 0.06);
  c.closePath(); c.fill();
  // body: elongated diamond, eyed side
  const body = () => {
    c.beginPath();
    c.moveTo(L * 0.46, L * 0.0);
    c.quadraticCurveTo(L * 0.30, -L * 0.17, L * 0.02, -L * 0.19);
    c.quadraticCurveTo(-L * 0.22, -L * 0.15, -L * 0.32, -L * 0.03);
    c.quadraticCurveTo(-L * 0.20, L * 0.15, L * 0.04, L * 0.18);
    c.quadraticCurveTo(L * 0.30, L * 0.15, L * 0.46, L * 0.0);
    c.closePath();
  };
  body();
  const g = c.createLinearGradient(0, -L * 0.2, 0, L * 0.18);
  g.addColorStop(0, '#5f5336'); g.addColorStop(0.6, '#85744e'); g.addColorStop(1, '#a3926a');
  c.fillStyle = g; c.fill();
  c.save(); body(); c.clip();
  for (let i = 0; i < 34; i++) {
    const x = -L * 0.3 + hrand(i * 2) * L * 0.7;
    const y = (hrand(i * 2 + 1) - 0.5) * L * 0.32;
    c.fillStyle = i % 3 === 0 ? 'rgba(210,195,150,0.35)' : 'rgba(50,42,26,0.38)';
    c.beginPath(); c.ellipse(x, y, L * (0.015 + hrand(i) * 0.02), L * (0.01 + hrand(i + 7) * 0.015), hrand(i + 2) * 3, 0, TAU); c.fill();
  }
  // lateral line arch over pectoral
  c.strokeStyle = 'rgba(40,34,20,0.35)'; c.lineWidth = Math.max(0.6, L * 0.007);
  c.beginPath(); c.moveTo(-L * 0.3, 0); c.quadraticCurveTo(L * 0.05, -L * 0.02, L * 0.18, -L * 0.07); c.quadraticCurveTo(L * 0.26, -L * 0.1, L * 0.34, -L * 0.03); c.stroke();
  c.restore();
  body(); c.strokeStyle = 'rgba(50,42,26,0.6)'; c.lineWidth = Math.max(0.7, L * 0.008); c.stroke();
  // both eyes on the upper (eyed) side near the head
  realisticEye(c, L * 0.33, -L * 0.065, L * 0.026, o.blink, false);
  realisticEye(c, L * 0.27, -L * 0.10, L * 0.024, o.blink, false);
  // mouth
  c.strokeStyle = 'rgba(30,25,15,0.7)'; c.lineWidth = Math.max(0.7, L * 0.009);
  c.beginPath(); c.moveTo(L * 0.455, L * 0.005); c.lineTo(L * 0.38, L * 0.035 + (o.chomp || 0) * L * 0.03); c.stroke();
  c.restore();
}

function drawPuffer(c, L, phase, o) {
  c.save();
  const wag = Math.sin(phase) * 0.25;
  // tail
  c.save(); c.translate(-L * 0.30, 0); c.rotate(wag);
  c.fillStyle = 'rgba(170, 150, 90, 0.85)';
  c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(-L * 0.12, -L * 0.12, -L * 0.2, -L * 0.13); c.quadraticCurveTo(-L * 0.17, 0, -L * 0.2, L * 0.13); c.quadraticCurveTo(-L * 0.12, L * 0.12, 0, 0); c.fill();
  c.restore();
  // small dorsal and anal near tail
  c.fillStyle = 'rgba(170, 150, 90, 0.85)';
  c.beginPath(); c.moveTo(-L * 0.12, -L * 0.22); c.quadraticCurveTo(-L * 0.24, -L * 0.34, -L * 0.26, -L * 0.2); c.lineTo(-L * 0.22, -L * 0.18); c.fill();
  c.beginPath(); c.moveTo(-L * 0.12, L * 0.22); c.quadraticCurveTo(-L * 0.24, L * 0.34, -L * 0.26, L * 0.2); c.lineTo(-L * 0.22, L * 0.18); c.fill();
  // spines
  c.strokeStyle = 'rgba(90, 78, 46, 0.75)'; c.lineWidth = Math.max(0.6, L * 0.012);
  c.beginPath();
  for (let i = 0; i < 26; i++) {
    const an = i / 26 * TAU;
    if (Math.cos(an) < -0.75) continue;
    const rx = Math.cos(an) * L * 0.36, ry = Math.sin(an) * L * 0.31;
    c.moveTo(rx * 0.92, ry * 0.92); c.lineTo(rx * 1.12, ry * 1.14);
  }
  c.stroke();
  // body
  c.beginPath(); c.ellipse(0, 0, L * 0.37, L * 0.32, 0, 0, TAU);
  const g = c.createLinearGradient(0, -L * 0.32, 0, L * 0.32);
  g.addColorStop(0, '#6f6840'); g.addColorStop(0.45, '#b3a468'); g.addColorStop(1, '#ece6cf');
  c.fillStyle = g; c.fill();
  c.save(); c.clip();
  c.fillStyle = 'rgba(50, 44, 24, 0.55)';
  for (let i = 0; i < 22; i++) {
    const x = (hrand(i * 2) - 0.5) * L * 0.66, y = (hrand(i * 2 + 1) - 0.6) * L * 0.5;
    c.beginPath(); c.arc(x, y, L * (0.012 + hrand(i) * 0.012), 0, TAU); c.fill();
  }
  c.restore();
  c.strokeStyle = 'rgba(60, 52, 30, 0.6)'; c.lineWidth = Math.max(0.7, L * 0.01);
  c.beginPath(); c.ellipse(0, 0, L * 0.37, L * 0.32, 0, 0, TAU); c.stroke();
  // pectoral
  c.save(); c.translate(L * 0.08, L * 0.04); c.rotate(0.3 + Math.sin(phase * 1.5) * 0.25);
  c.fillStyle = 'rgba(190, 172, 110, 0.8)';
  c.beginPath(); c.ellipse(-L * 0.06, L * 0.03, L * 0.08, L * 0.045, 0.3, 0, TAU); c.fill();
  c.restore();
  // beak mouth
  c.fillStyle = '#d8d0b0'; c.strokeStyle = 'rgba(50,40,20,0.7)';
  c.beginPath(); c.moveTo(L * 0.33, -L * 0.02); c.lineTo(L * 0.40, 0.0 + (o.chomp || 0) * L * 0.01); c.lineTo(L * 0.33, L * 0.05 + (o.chomp || 0) * L * 0.04); c.closePath(); c.fill(); c.stroke();
  realisticEye(c, L * 0.18, -L * 0.11, L * 0.05, o.blink, false);
  c.restore();
}

function drawFish(c, sp, L, o) { drawRealisticFish(c, sp, L, o); }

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
  resetStick();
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
  resetStick();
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
  resetStick();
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
    resetStick();
    return;
  }
  p.x = worldW() / 2; p.y = worldH() / 2; p.vx = 0; p.vy = 0;
  p.invuln = 3;
  // push nearby threats away
  for (const f of S.fishes) if (relation(f) === 'danger' && Math.hypot(f.x - p.x, f.y - p.y) < 200) f.x += (f.x < p.x ? -1 : 1) * 220;
  banner('Ouch!', S.lives + (S.lives === 1 ? ' life left' : ' lives left'), 1.2);
}

// ---------- input: floating joystick ----------
// The stick lives in CSS px. Touching down anywhere in the play area (not on a HUD button)
// centres the base under the thumb; the knob follows the drag, clamped to the base radius.
const STICK_R = 58;          // base radius, CSS px
const STICK_DEAD = 0.14;     // dead zone fraction
const STICK_DASH = 0.90;     // push past this fraction for the dash boost
const stick = { active: false, id: null, ox: 0, oy: 0, kx: 0, ky: 0, x: 0, y: 0, mag: 0, dash: false };
const keys = {};
function resetStick() {
  stick.active = false; stick.id = null; stick.kx = 0; stick.ky = 0; stick.x = 0; stick.y = 0; stick.mag = 0; stick.dash = false;
}
function moveKnob(cx, cy) {
  let dx = cx - stick.ox, dy = cy - stick.oy;
  const d = Math.hypot(dx, dy);
  if (d > STICK_R) { dx = dx / d * STICK_R; dy = dy / d * STICK_R; }
  stick.kx = dx; stick.ky = dy;
  stick.mag = Math.min(1, d / STICK_R);
  if (stick.mag > STICK_DEAD) {
    const t = (stick.mag - STICK_DEAD) / (1 - STICK_DEAD);
    const cd = Math.hypot(dx, dy) || 1; // dx, dy are clamped, so normalise by their own length
    stick.x = dx / cd * t; stick.y = dy / cd * t;
  } else { stick.x = 0; stick.y = 0; }
  stick.dash = stick.mag >= STICK_DASH;
}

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
  if (S.screen === 'play' && !stick.active) {
    stick.active = true; stick.id = id;
    stick.ox = cx; stick.oy = cy;
    moveKnob(cx, cy);
  }
}
function onMove(cx, cy, id) {
  if (stick.active && stick.id === id) moveKnob(cx, cy);
}
function onUp(id) { if (stick.active && stick.id === id) resetStick(); }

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
const MOVE_KEYS = ['arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'a', 'd', 'w', 's'];
window.addEventListener('keydown', e => {
  if (e.key === 'Escape' || e.key === 'p') { if (S.screen === 'play') S.screen = 'pause'; else if (S.screen === 'pause') S.screen = 'play'; }
  const k = (e.key || '').toLowerCase();
  if (MOVE_KEYS.includes(k)) { keys[k] = true; if (S.screen === 'play') e.preventDefault(); }
});
window.addEventListener('keyup', e => { keys[(e.key || '').toLowerCase()] = false; });
window.addEventListener('blur', () => { for (const k of MOVE_KEYS) keys[k] = false; resetStick(); });
function keyVector() {
  let x = (keys.arrowright || keys.d ? 1 : 0) - (keys.arrowleft || keys.a ? 1 : 0);
  let y = (keys.arrowdown || keys.s ? 1 : 0) - (keys.arrowup || keys.w ? 1 : 0);
  const d = Math.hypot(x, y);
  return d > 0 ? { x: x / d, y: y / d, on: true } : { x: 0, y: 0, on: false };
}
document.addEventListener('visibilitychange', () => { if (document.hidden && S.screen === 'play') { S.screen = 'pause'; resetStick(); } });

// ---------- update ----------
function update(dt) {
  S.time += dt;
  const t = S.time;
  // ambient bubbles
  if (Math.random() < dt * 2.5) S.bubbles.push({ x: rand(0, W), y: H + 10, r: rand(2, 6) * U, vy: rand(20, 45) * U, ph: rand(0, TAU) });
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

  // player movement: floating joystick (or WASD / arrows). Speed follows how far the knob is pushed.
  p.size = lerp(p.size, p.targetSize, 1 - Math.exp(-dt * 3));
  const topSpeed = 450 * (0.92 + 0.08 * p.size / STAGE_SIZE[0]);
  let ix = 0, iy = 0, driving = false, dashing = false;
  if (stick.active) {
    ix = stick.x; iy = stick.y; driving = stick.mag > STICK_DEAD; dashing = driving && stick.dash;
  } else {
    const kv = keyVector();
    if (kv.on) { ix = kv.x; iy = kv.y; driving = true; }
  }
  if (driving) {
    const boost = dashing ? 1.5 : 1;
    const dvx = ix * topSpeed * boost, dvy = iy * topSpeed * boost;
    const k = 1 - Math.exp(-dt * 12);
    p.vx += (dvx - p.vx) * k; p.vy += (dvy - p.vy) * k;
  } else {
    // glide to a stop over ~0.4 s
    const k = Math.exp(-dt * 8);
    p.vx *= k; p.vy *= k;
    if (Math.hypot(p.vx, p.vy) < 2) { p.vx = 0; p.vy = 0; }
  }
  p.dash = dashing;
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
  if (p.dash && spd > 60) {
    p.dashT = (p.dashT || 0) - dt;
    if (p.dashT <= 0) {
      p.dashT = 0.035;
      const bx = p.x - p.face * p.size * 0.5, by = p.y + rand(-p.size * 0.15, p.size * 0.15);
      S.particles.push({ x: bx, y: by, vx: -p.vx * 0.12 + rand(-8, 8), vy: -p.vy * 0.12 + rand(-8, 8) - 6, r: rand(1.8, 4), t: 0.55, max: 0.55, bubble: true });
    }
  }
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
  const base = style.primary ? ['#e2c27e', '#c39a4e'] : style.danger ? ['#d98a7c', '#b85a4c'] : ['#f1efe6', '#d3d8d2'];
  g.addColorStop(0, base[0]); g.addColorStop(1, base[1]);
  rr(ctx, x, y, w, h, r); ctx.fillStyle = g; ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 2.5; ctx.strokeStyle = style.primary ? '#7d6230' : '#6d7f86'; ctx.stroke();
  // gloss
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  rr(ctx, x + 4, y + 3, w - 8, h * 0.38, r * 0.7); ctx.fill();
  ctx.restore();
  if (style.locked) { ctx.save(); rr(ctx, x, y, w, h, r); ctx.fillStyle = 'rgba(10,40,80,0.55)'; ctx.fill(); ctx.restore(); }
  text(label, x + w / 2, y + h / 2 + 1, style.font || h * 0.42, style.locked ? '#cfd8e3' : style.primary ? '#3b2c10' : '#23383f', 'center', 800);
  if (!style.locked) S.buttons.push({ x, y, w, h, action });
}

function iconButton(kind, x, y, s, action) {
  ctx.save();
  ctx.beginPath(); ctx.arc(x + s / 2, y + s / 2, s / 2, 0, TAU);
  ctx.fillStyle = 'rgba(8, 30, 42, 0.55)'; ctx.fill();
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
  rr(ctx, left, top, 150 * U, 34 * U, 10 * U); ctx.fillStyle = 'rgba(8,30,42,0.5)'; ctx.fill();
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
    const g = ctx.createLinearGradient(bx, 0, bx + bw, 0); g.addColorStop(0, '#8fbf7a'); g.addColorStop(1, '#d9c27e');
    ctx.fillStyle = g; ctx.fillRect(bx, by, bw * frac, bh);
    ctx.restore();
  }
  ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,0.8)'; rr(ctx, bx, by, bw, bh, bh / 2); ctx.stroke();
  const label = S.mode === 'level' ? 'Level ' + (S.level + 1) + '  ·  Stage ' + S.stage + '/3' : 'Size ' + S.stage;
  text(label, W / 2, by + bh + 14 * U, fs * 0.85, '#fff', 'center', 800, 'rgba(5,40,85,0.7)');
  ctx.restore();
  // buttons
  const bs = clamp(40 * U, 36, 52);
  iconButton('pause', right - bs, top, bs, () => { S.screen = 'pause'; resetStick(); });
  iconButton(muted ? 'muted' : 'sound', right - bs * 2 - 10, top, bs, () => { muted = !muted; store.set('muted', muted); });
  // combo
  if (S.combo > 1) {
    const a = clamp(S.comboTimer / 0.4, 0, 1);
    ctx.save(); ctx.globalAlpha = a;
    text('Combo x' + Math.min(S.combo, 8), W / 2, by + bh + 38 * U, fs * 1.3, '#f0d79a', 'center', 800, 'rgba(20,40,50,0.8)');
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
  // indicators: subtle soft rings
  if (S.screen === 'play') {
    if (rel === 'eat') {
      ctx.save();
      if (f.ediblePred) {
        ctx.strokeStyle = 'rgba(240, 205, 110, 0.75)'; ctx.lineWidth = 2.2;
      } else {
        ctx.strokeStyle = 'rgba(150, 225, 140, 0.42)'; ctx.lineWidth = 1.6;
      }
      ctx.beginPath(); ctx.ellipse(0, 0, L * 0.66, L * 0.40, 0, 0, TAU); ctx.stroke();
      ctx.restore();
    } else if (rel === 'danger') {
      ctx.save();
      ctx.strokeStyle = 'rgba(235, 105, 90, ' + (0.38 + 0.14 * Math.sin(S.time * 5)) + ')';
      ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.ellipse(0, 0, L * 0.66, L * 0.40, 0, 0, TAU); ctx.stroke();
      ctx.restore();
    }
  }
  if (f.dir < 0) ctx.scale(-1, 1);
  ctx.rotate(f.tilt || 0);
  drawFish(ctx, f.sp, L, { tail: f.tail, blink: f.blink > 0, chomp: rel === 'danger' && S.screen === 'play' ? 0.35 : 0 });
  ctx.restore();
  if (f.ediblePred && S.screen === 'play') text('BONUS', f.x * U, (f.y - f.size * 0.55) * U, 12 * U, '#f0d79a', 'center', 800, 'rgba(20,40,50,0.8)');
}

function drawPlayer() {
  const p = S.player;
  if (p.invuln > 0 && Math.floor(S.time * 10) % 2 === 0) return;
  ctx.save();
  ctx.translate(p.x * U, p.y * U);
  if (p.face < 0) ctx.scale(-1, 1);
  ctx.rotate(p.tilt * p.face);
  if (p.dash) {
    // subtle speed streaks trailing behind
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineWidth = Math.max(1.2, p.size * 0.035) * U;
    for (let i = -1; i <= 1; i++) {
      const yy = i * p.size * 0.16 * U, x0 = -p.size * (0.48 + Math.abs(i) * 0.08) * U;
      const len = p.size * (i === 0 ? 0.55 : 0.38) * U * (0.85 + 0.15 * Math.sin(S.time * 30 + i));
      const g = ctx.createLinearGradient(x0, 0, x0 - len, 0);
      g.addColorStop(0, 'rgba(236,240,232,0.55)'); g.addColorStop(1, 'rgba(236,240,232,0)');
      ctx.strokeStyle = g; ctx.beginPath(); ctx.moveTo(x0, yy); ctx.lineTo(x0 - len, yy); ctx.stroke();
    }
    ctx.restore();
  }
  drawFish(ctx, PLAYER, p.size * U, { tail: p.tail, chomp: p.chomp, bigEye: true });
  ctx.restore();
}

function drawJoystick() {
  if (!stick.active || S.screen !== 'play') return;
  const R = STICK_R, kr = R * 0.42;
  ctx.save();
  // base: soft slate disc with a muted cream rim
  ctx.beginPath(); ctx.arc(stick.ox, stick.oy, R, 0, TAU);
  ctx.fillStyle = 'rgba(22, 48, 62, 0.30)'; ctx.fill();
  ctx.lineWidth = 2.5; ctx.strokeStyle = 'rgba(241, 230, 200, 0.55)'; ctx.stroke();
  ctx.beginPath(); ctx.arc(stick.ox, stick.oy, R * STICK_DASH, 0, TAU);
  ctx.lineWidth = 1; ctx.strokeStyle = stick.dash ? 'rgba(226, 180, 106, 0.75)' : 'rgba(241, 230, 200, 0.22)'; ctx.stroke();
  // direction ticks
  ctx.strokeStyle = 'rgba(241, 230, 200, 0.35)'; ctx.lineWidth = 1.5;
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2;
    ctx.beginPath(); ctx.moveTo(stick.ox + Math.cos(a) * R * 0.78, stick.oy + Math.sin(a) * R * 0.78);
    ctx.lineTo(stick.ox + Math.cos(a) * R * 0.88, stick.oy + Math.sin(a) * R * 0.88); ctx.stroke();
  }
  // knob
  const kx = stick.ox + stick.kx, ky = stick.oy + stick.ky;
  ctx.shadowColor = 'rgba(0,0,0,0.3)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 2;
  const g = ctx.createRadialGradient(kx - kr * 0.3, ky - kr * 0.35, kr * 0.1, kx, ky, kr);
  if (stick.dash) { g.addColorStop(0, 'rgba(246, 226, 180, 0.85)'); g.addColorStop(1, 'rgba(206, 164, 96, 0.75)'); }
  else { g.addColorStop(0, 'rgba(244, 238, 222, 0.80)'); g.addColorStop(1, 'rgba(176, 190, 188, 0.65)'); }
  ctx.beginPath(); ctx.arc(kx, ky, kr, 0, TAU); ctx.fillStyle = g; ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(241, 230, 200, 0.8)'; ctx.stroke();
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
  text(b.a, 0, 0, clamp(46 * U, 30, 64), '#f1e6c8', 'center', 800, 'rgba(10,34,46,0.85)');
  text(b.b, 0, 44 * U, clamp(22 * U, 16, 30), '#fff', 'center', 700, 'rgba(10,34,46,0.85)');
  ctx.restore();
}

function panel(w, h) {
  const x = W / 2 - w / 2, y = H / 2 - h / 2;
  ctx.save();
  ctx.fillStyle = 'rgba(3, 25, 55, 0.45)'; ctx.fillRect(0, 0, W, H);
  ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 20; ctx.shadowOffsetY = 6;
  const g = ctx.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, 'rgba(36, 84, 104, 0.95)'); g.addColorStop(1, 'rgba(16, 48, 66, 0.95)');
  rr(ctx, x, y, w, h, 22); ctx.fillStyle = g; ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(225,230,222,0.55)'; ctx.stroke();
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
  text('Feeding', 0, -ts * 0.5, ts, '#f1e6c8', 'center', 800, 'rgba(10,34,46,0.85)');
  text('Frenzy', 0, ts * 0.52, ts * 1.1, '#e2b46a', 'center', 800, 'rgba(10,34,46,0.85)');
  ctx.restore();

  const bw = clamp(230 * U, 190, 300), bh = clamp(56 * U, 46, 66);
  let y = portrait ? H * 0.42 : H * 0.5;
  button('Level Mode', cx - bw / 2, y, bw, bh, () => { S.screen = 'levels'; }, { primary: true });
  y += bh + 14 * U;
  button('Endless Mode', cx - bw / 2, y, bw, bh, () => startEndless());
  y += bh + 18 * U;
  const unlocked = progress.unlocked;
  text('Levels unlocked: ' + unlocked + ' / ' + LEVELS.length + '     Endless best: ' + endlessBest, cx, y, clamp(15 * U, 12, 20), '#fff', 'center', 700, 'rgba(5,40,85,0.7)');
  text('Touch and drag anywhere to swim. Eat fish smaller than you!', cx, H - safe.b - 22 * U, clamp(15 * U, 12, 20), '#e6f4ff', 'center', 700, 'rgba(5,40,85,0.7)');
  const bs = clamp(40 * U, 36, 52);
  iconButton(muted ? 'muted' : 'sound', W - safe.r - bs - 10, safe.t + 8, bs, () => { muted = !muted; store.set('muted', muted); });
}

function drawLevels() {
  for (const f of ambient) drawFishEntity(f);
  const portrait = H > W;
  const cols = portrait ? 2 : 5, rows = portrait ? 5 : 2;
  const pw = Math.min(W - safe.l - safe.r - 20, cols * 130 * U + 40), ph = Math.min(H - safe.t - safe.b - 16, rows * 90 * U + 130 * U);
  const pn = panel(pw, ph);
  text('Choose a Level', W / 2, pn.y + 32 * U, clamp(28 * U, 20, 36), '#f1e6c8', 'center', 800, 'rgba(10,34,46,0.8)');
  const gap = 10 * U;
  const cw = (pw - 40 - gap * (cols - 1)) / cols, ch = Math.min(cw * 0.75, (ph - 120 * U - gap * (rows - 1)) / rows);
  const gx = pn.x + 20, gy = pn.y + 60 * U;
  for (let i = 0; i < LEVELS.length; i++) {
    const c = i % cols, r = Math.floor(i / cols);
    const x = gx + c * (cw + gap), y = gy + r * (ch + gap);
    const locked = i + 1 > progress.unlocked;
    button('', x, y, cw, ch, () => startLevel(i), { locked, primary: !locked && i + 1 === progress.unlocked });
    if (!locked) text(String(i + 1), x + cw / 2, y + ch * 0.5, ch * 0.4, '#23383f', 'center', 800);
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
      text(nm, x + cw / 2, y + ch * 0.19, Math.min(cw * 0.125, 13 * U), '#23383f', 'center', 700);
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
  ctx.fillStyle = on ? '#e6c47a' : 'rgba(35,56,63,0.25)'; ctx.fill();
  ctx.lineWidth = 1; ctx.strokeStyle = on ? '#8a6a30' : 'rgba(35,56,63,0.3)'; ctx.stroke();
  ctx.restore();
}

function drawPause() {
  const pw = Math.min(W - 30, 340 * U), ph = Math.min(H - 20, 300 * U);
  const pn = panel(pw, ph);
  text('Paused', W / 2, pn.y + 42 * U, clamp(34 * U, 24, 44), '#f1e6c8', 'center', 800, 'rgba(10,34,46,0.8)');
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
  text(title, cx, pn.y + 40 * U, clamp(34 * U, 24, 44), kind === 'gameover' || kind === 'endlessover' ? '#ffb3a8' : '#f1e6c8', 'center', 800, 'rgba(10,34,46,0.8)');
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
  drawJoystick();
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
window.__frenzie = { S, startLevel, startEndless, SPECIES, LEVELS, relation, stick, resetStick };
})();

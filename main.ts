// Snowman on his first beach job: a melting ice-cream seller, drawn
// procedurally with signed-distance shapes, supersampled 2x, PNG by hand.
import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { join } from "node:path";

const OUT = 1024, S = 2, W = OUT * S;
const buf = new Float32Array(W * W * 3);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
function hex(h) { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
function mix(c1, c2, t) { return [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)]; }
const INK = hex("#173a5e");

function blend(px, py, c, a) {
  if (a <= 0 || px < 0 || py < 0 || px >= W || py >= W) return;
  const i = (py * W + px) * 3;
  buf[i] = lerp(buf[i], c[0], a); buf[i + 1] = lerp(buf[i + 1], c[1], a); buf[i + 2] = lerp(buf[i + 2], c[2], a);
}
// paint: color array, or fn(x,y)->[r,g,b] / [r,g,b,alpha]
function shape(x0, y0, x1, y1, dist, paint, alpha = 1) {
  const ax = Math.max(0, Math.floor(x0 * S)), bx = Math.min(W - 1, Math.ceil(x1 * S));
  const ay = Math.max(0, Math.floor(y0 * S)), by = Math.min(W - 1, Math.ceil(y1 * S));
  for (let py = ay; py <= by; py++) {
    const y = (py + 0.5) / S;
    for (let px = ax; px <= bx; px++) {
      const x = (px + 0.5) / S;
      const cov = clamp(0.5 - dist(x, y) * S, 0, 1);
      if (cov <= 0) continue;
      let c = typeof paint === "function" ? paint(x, y) : paint;
      blend(px, py, c, cov * alpha * (c.length > 3 ? c[3] : 1));
    }
  }
}
const ellD = (cx, cy, rx, ry, rot = 0) => (x, y) => {
  let dx = x - cx, dy = y - cy;
  if (rot) { const c = Math.cos(rot), s = Math.sin(rot); const tx = dx * c + dy * s; dy = -dx * s + dy * c; dx = tx; }
  const q = Math.hypot(dx / rx, dy / ry);
  return (q - 1) * Math.min(rx, ry);
};
function ellipse(cx, cy, rx, ry, paint, rot = 0, alpha = 1) {
  const r = Math.max(rx, ry) + 3;
  shape(cx - r, cy - r, cx + r, cy + r, ellD(cx, cy, rx, ry, rot), paint, alpha);
}
function ellipseStroke(cx, cy, rx, ry, w, paint, rot = 0, alpha = 1) {
  const d = ellD(cx, cy, rx, ry, rot), r = Math.max(rx, ry) + w + 3;
  shape(cx - r, cy - r, cx + r, cy + r, (x, y) => Math.abs(d(x, y)) - w / 2, paint, alpha);
}
const circ = (cx, cy, r, paint, alpha = 1) => ellipse(cx, cy, r, r, paint, 0, alpha);
function segD(x, y, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy || 1;
  const t = clamp(((x - x1) * dx + (y - y1) * dy) / L, 0, 1);
  return Math.hypot(x - (x1 + dx * t), y - (y1 + dy * t));
}
function capsule(x1, y1, x2, y2, w, paint, alpha = 1) {
  const p = w / 2 + 3;
  shape(Math.min(x1, x2) - p, Math.min(y1, y2) - p, Math.max(x1, x2) + p, Math.max(y1, y2) + p,
    (x, y) => segD(x, y, x1, y1, x2, y2) - w / 2, paint, alpha);
}
function polyD(pts) {
  return (x, y) => {
    let inside = false, d = 1e9;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
      d = Math.min(d, segD(x, y, xi, yi, xj, yj));
    }
    return inside ? -d : d;
  };
}
function poly(pts, paint, alpha = 1) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  shape(x0 - 3, y0 - 3, x1 + 3, y1 + 3, polyD(pts), paint, alpha);
}
function polyStroke(pts, w, paint, alpha = 1, close = true) {
  const n = close ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    capsule(a[0], a[1], b[0], b[1], w, paint, alpha);
  }
}
function rrect(cx, cy, hw, hh, r, paint, rot = 0, alpha = 1) {
  const R = Math.hypot(hw, hh) + 3, c = Math.cos(rot), s = Math.sin(rot);
  shape(cx - R, cy - R, cx + R, cy + R, (x, y) => {
    let dx = x - cx, dy = y - cy;
    const tx = dx * c + dy * s; dy = -dx * s + dy * c; dx = tx;
    const qx = Math.abs(dx) - (hw - r), qy = Math.abs(dy) - (hh - r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  }, paint, alpha);
}
function bez(p0, p1, p2, p3, n = 24) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    pts.push([u*u*u*p0[0] + 3*u*u*t*p1[0] + 3*u*t*t*p2[0] + t*t*t*p3[0],
              u*u*u*p0[1] + 3*u*u*t*p1[1] + 3*u*t*t*p2[1] + t*t*t*p3[1]]);
  }
  return pts;
}
const strokePath = (pts, w, paint, alpha = 1) => polyStroke(pts, w, paint, alpha, false);
// melt drip hanging from (x,y): narrow neck, round bulb at the bottom
function drip(x, y, l, w, paint, alpha = 1) {
  const pts = [...bez([x - w * 0.45, y], [x - w * 0.5, y + l * 0.4], [x - w, y + l * 0.62], [x - w * 0.82, y + l * 0.88]),
               ...bez([x - w * 0.82, y + l * 0.88], [x - w * 0.5, y + l * 1.04], [x + w * 0.5, y + l * 1.04], [x + w * 0.82, y + l * 0.88]).slice(1),
               ...bez([x + w * 0.82, y + l * 0.88], [x + w, y + l * 0.62], [x + w * 0.5, y + l * 0.4], [x + w * 0.45, y]).slice(1)];
  poly(pts, paint, alpha);
  ellipse(x - w * 0.34, y + l * 0.78, w * 0.2, l * 0.13, hex("#ffffff"), 0.3, 0.6 * alpha);
}
// deterministic speckle
let seed = 1234567;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

// ---------- sky ----------
const skyTop = hex("#1fa8f5"), skyBot = hex("#c8f4ff");
shape(-2, -2, 1026, 470, (x, y) => y - 468, (x, y) => mix(skyTop, skyBot, clamp(y / 460, 0, 1)));
// sun with glow + rays, top right, fierce
const sunX = 862, sunY = 128;
ellipse(sunX, sunY, 210, 210, (x, y) => {
  const d = Math.hypot(x - sunX, y - sunY) / 210;
  return [...mix(hex("#fff3a6"), hex("#ffe066"), d), clamp(0.85 * (1 - d), 0, 0.85)];
});
for (let i = 0; i < 12; i++) {
  const a = i / 12 * Math.PI * 2 + 0.26, r1 = 104, r2 = i % 2 ? 148 : 172;
  capsule(sunX + Math.cos(a) * r1, sunY + Math.sin(a) * r1, sunX + Math.cos(a) * r2, sunY + Math.sin(a) * r2, 17, hex("#ffb703"), 0.95);
}
circ(sunX, sunY, 96, (x, y) => mix(hex("#ffe45e"), hex("#ff9e00"), clamp((y - sunY + 96) / 192, 0, 1)));
ellipseStroke(sunX, sunY, 96, 96, 6, hex("#e07b00"), 0, 0.55);
// heat squiggles near sun
for (const [hx, hy] of [[700, 210], [752, 268], [668, 300]]) {
  strokePath(bez([hx, hy], [hx - 16, hy - 26], [hx + 16, hy - 44], [hx, hy - 72]), 7, hex("#ff8c42"), 0.75);
}
// clouds
function cloud(cx, cy, s, alpha = 1) {
  const c = hex("#ffffff");
  ellipse(cx, cy, 92 * s, 34 * s, c, 0, alpha);
  circ(cx - 52 * s, cy - 16 * s, 36 * s, c, alpha);
  circ(cx + 6 * s, cy - 30 * s, 46 * s, c, alpha);
  circ(cx + 58 * s, cy - 12 * s, 32 * s, c, alpha);
  ellipse(cx, cy + 16 * s, 84 * s, 20 * s, hex("#dff6ff"), 0, 0.8 * alpha);
}
cloud(168, 118, 1.05); cloud(478, 74, 0.72, 0.95); cloud(96, 262, 0.6, 0.9);
// birds
for (const [bx, by, bs] of [[330, 150, 1], [408, 196, 0.7], [262, 214, 0.6]]) {
  strokePath(bez([bx - 26 * bs, by], [bx - 12 * bs, by - 14 * bs], [bx - 4 * bs, by - 12 * bs], [bx, by]), 5.5, INK, 0.8);
  strokePath(bez([bx, by], [bx + 4 * bs, by - 12 * bs], [bx + 12 * bs, by - 14 * bs], [bx + 26 * bs, by]), 5.5, INK, 0.8);
}

// ---------- sea ----------
const seaTop = hex("#00b4d8"), seaBot = hex("#48e0c8");
shape(-2, 438, 1026, 600, (x, y) => Math.max(440 - y, y - 598), (x, y) => mix(seaTop, seaBot, clamp((y - 440) / 160, 0, 1)));
for (let i = 0; i < 46; i++) {
  const wx = rnd() * 1024, wy = 462 + rnd() * 118, wl = 22 + rnd() * 46;
  capsule(wx, wy, wx + wl, wy, 5, hex("#ffffff"), 0.28 + rnd() * 0.3);
}
// sailboat
poly([[96, 512], [196, 512], [176, 540], [114, 540]], hex("#e63946"));
poly([[146, 506], [146, 420], [196, 506]], hex("#ffffff"));
poly([[138, 506], [138, 440], [104, 506]], hex("#ffd166"));
capsule(146, 414, 146, 512, 6, hex("#7f4f24"));
poly([[146, 414], [178, 424], [146, 436]], hex("#ff5964"));

// ---------- sand ----------
const sandTop = hex("#ffe8b0"), sandBot = hex("#f7c873");
shape(-2, 560, 1026, 1026, (x, y) => 560 + Math.sin(x / 150) * 14 - y,
  (x, y) => mix(sandTop, sandBot, clamp((y - 560) / 460, 0, 1)));
// foam edge
for (let x = -20; x < 1060; x += 64) ellipse(x, 574 + Math.sin(x / 150) * 14, 46, 13, hex("#ffffff"), 0, 0.85);
for (let i = 0; i < 260; i++) {
  const sx = rnd() * 1024, sy = 600 + rnd() * 410;
  ellipse(sx, sy, 2.5 + rnd() * 4, 1.6 + rnd() * 2.4, rnd() > 0.5 ? hex("#e8a94e") : hex("#fff3d0"), 0, 0.55);
}
// distant beach umbrella + towel, left
capsule(88, 700, 112, 606, 7, hex("#8a5a2b"));
poly(bez([18, 622], [60, 552], [150, 552], [196, 622]).concat([[150, 606], [108, 622], [64, 606]]), hex("#ff5964"));
poly(bez([64, 606], [82, 566], [100, 560], [108, 622]).concat([[86, 610]]), hex("#ffffff"), 0.9);
ellipse(116, 756, 84, 14, hex("#d98e3b"), 0, 0.4);
rrect(112, 724, 74, 26, 10, hex("#4cc9f0"), -0.06);
rrect(112, 724, 74, 9, 6, hex("#ffffff"), -0.06, 0.85);
rrect(72, 724, 10, 26, 5, hex("#ff5964"), -0.06, 0.9);
rrect(152, 724, 10, 26, 5, hex("#ffd166"), -0.06, 0.9);

// ---------- ground shadows ----------
ellipse(392, 902, 268, 44, hex("#d98e3b"), 0, 0.45);
ellipse(762, 902, 232, 40, hex("#d98e3b"), 0, 0.45);

// ---------- melt puddle (under snowman) ----------
ellipse(392, 902, 296, 58, (x, y) => mix(hex("#bdeaff"), hex("#6fc7f2"), clamp((y - 850) / 110, 0, 1)));
ellipseStroke(392, 902, 296, 58, 5, hex("#ffffff"), 0, 0.8);
ellipse(268, 888, 104, 16, hex("#ffffff"), -0.04, 0.75);
ellipse(522, 918, 78, 12, hex("#ffffff"), 0, 0.55);
ellipse(392, 934, 150, 13, hex("#dff6ff"), 0, 0.7);
drip(168, 884, 26, 13, hex("#8fd8f7"), 0.9);
drip(624, 878, 30, 14, hex("#8fd8f7"), 0.9);

// ---------- ice cream cart (right) ----------
const cartX = 756;
// canopy poles
capsule(612, 640, 600, 392, 11, hex("#7f4f24"));
capsule(906, 640, 918, 392, 11, hex("#7f4f24"));
// canopy: scalloped stripes
{
  const top = bez([566, 428], [640, 300], [880, 300], [952, 428], 40);
  const scallop = [];
  for (let i = 0; i <= 8; i++) scallop.push([952 - i * 48.25, 428 + (i % 2 ? 20 : 0)]);
  poly(top.concat(scallop), hex("#ff5964"));
  // white stripes clipped by re-drawing wedges toward apex
  for (let i = 0; i < 4; i++) {
    const bx = 614 + i * 96.5;
    poly([[759, 322], [bx, 440], [bx + 48, 440]], hex("#ffffff"), 0.96);
  }
  polyStroke(top, 7, hex("#c92a3a"), 1, false);
  circ(759, 312, 17, hex("#ffd166")); ellipseStroke(759, 312, 17, 17, 5, hex("#e07b00"), 0, 0.6);
}
// hanging cone sign under canopy (icon, no text)
{
  capsule(759, 448, 759, 478, 5, hex("#7f4f24"));
  circ(759, 506, 34, hex("#ffffff")); ellipseStroke(759, 506, 34, 34, 5, INK, 0, 0.85);
  poly([[744, 508], [774, 508], [759, 534]], hex("#e8a94e"));
  circ(759, 498, 15, hex("#ff8fab")); circ(750, 490, 6, hex("#ff5964"));
}
// cart body
rrect(cartX, 742, 168, 128, 26, (x, y) => mix(hex("#ffffff"), hex("#ffe3ec"), clamp((y - 614) / 256, 0, 1)));
rrect(cartX, 742, 168, 128, 26, (x, y) => [...INK, 0]); // no-op keep order
// striped skirt
for (let i = 0; i < 7; i++) {
  if (i % 2) continue;
  rrect(612 + i * 48, 822, 24, 48, 8, hex("#ff8fab"), 0, 0.95);
}
capsule(590, 776, 922, 776, 7, hex("#ff5964"), 0.9);
// glass case with tubs
rrect(cartX, 676, 146, 62, 18, hex("#caf0f8"), 0, 0.92);
const flavors = ["#ff8fab", "#95d5b2", "#ffd166", "#cdb4db", "#ff9770", "#90e0ef"];
flavors.forEach((f, i) => {
  const tx = 648 + i * 43.5;
  ellipse(tx, 672, 24, 17, hex(f));
  ellipse(tx - 7, 665, 9, 6, hex("#ffffff"), -0.4, 0.7);
  rrect(tx, 700, 23, 15, 5, hex("#e9ecef"));
});
capsule(628, 636, 700, 716, 13, hex("#ffffff"), 0.5);
capsule(712, 636, 756, 716, 8, hex("#ffffff"), 0.4);
ellipseStroke(cartX, 676, 146, 62, 0, INK); // placeholder width 0 draws nothing visible
polyStroke([[610, 630], [902, 630], [902, 722], [610, 722]], 6, INK, 0.75);
// counter top + cone stack + big display cone
rrect(cartX, 610, 182, 17, 9, hex("#7f4f24"));
for (let i = 0; i < 3; i++) poly([[852 + i * 26, 596], [876 + i * 26, 596], [864 + i * 26, 540 - i * 4]], hex("#e8a94e"));
{
  // sundae cups on the counter, clear of the cone the snowman offers
  for (const cx of [736, 792]) {
    poly([[cx - 20, 578], [cx + 20, 578], [cx + 12, 606], [cx - 12, 606]], hex("#caf0f8"));
    circ(cx, 570, 19, hex(cx === 736 ? "#ff8fab" : "#95d5b2"));
    circ(cx, 552, 7, hex("#e63946"));
  }
}
// wheels + handle
for (const wx of [648, 868]) {
  circ(wx, 884, 42, hex("#343a40")); circ(wx, 884, 26, hex("#e9ecef")); circ(wx, 884, 10, hex("#ff5964"));
  for (let i = 0; i < 4; i++) { const a = i * Math.PI / 4; capsule(wx - Math.cos(a) * 24, 884 - Math.sin(a) * 24, wx + Math.cos(a) * 24, 884 + Math.sin(a) * 24, 6, hex("#adb5bd")); }
}

// ---------- snowman ----------
const snow = (x, y) => mix(hex("#ffffff"), hex("#cfeaff"), clamp((y - 240) / 660, 0, 1));
// base: wide slumped
ellipse(392, 792, 196, 122, snow);
ellipse(392, 792, 196, 122, (x, y) => [...hex("#9fd4f5"), clamp((y - 830) / 90, 0, 0.55)]);
ellipseStroke(392, 792, 196, 122, 7, INK, 0, 0.8);
// middle
ellipse(392, 598, 148, 128, snow);
ellipseStroke(392, 598, 148, 128, 7, INK, 0, 0.8);
// apron (vendor) on middle+base
poly(bez([306, 560], [330, 700], [330, 800], [318, 866]).concat(bez([318, 866], [392, 888], [466, 866], [466, 866]).slice(1),
     bez([466, 866], [454, 800], [454, 700], [478, 560]).slice(1), bez([478, 560], [392, 592], [306, 560], [306, 560]).slice(1)),
     (x, y) => mix(hex("#ff5964"), hex("#d90429"), clamp((y - 560) / 320, 0, 1)));
for (let i = 0; i < 5; i++) capsule(330 + i * 32, 590, 326 + i * 32, 852, 13, hex("#ffffff"), 0.35);
// blank first-day name badge pinned to the apron chest
rrect(452, 612, 34, 20, 8, hex("#ffd60a"), 0.12);
circ(428, 604, 7, hex("#e07b00"));
capsule(440, 610, 466, 616, 6, hex("#e07b00"), 0.8);
capsule(442, 622, 460, 626, 6, hex("#e07b00"), 0.6);
rrect(392, 770, 58, 40, 12, hex("#ffffff"), 0, 0.92);
poly([[372, 792], [412, 792], [392, 822]], hex("#e8a94e"));
circ(392, 782, 17, hex("#ff8fab")); circ(392, 764, 7, hex("#e63946"));
// apron neck strap + bowtie
capsule(348, 520, 330, 566, 10, hex("#d90429")); capsule(436, 520, 454, 566, 10, hex("#d90429"));
poly([[392, 512], [348, 492], [348, 534]], hex("#ffd166")); poly([[392, 512], [436, 492], [436, 534]], hex("#ffd166"));
circ(392, 512, 13, hex("#ff9e00"));
// buttons peeking above apron
circ(392, 548, 9, hex("#343a40"));
// head, tilted slump: draw ellipse rotated
ellipse(386, 392, 122, 112, snow, 0.1);
ellipseStroke(386, 392, 122, 112, 7, INK, 0.1, 0.8);
ellipse(340, 330, 52, 30, hex("#ffffff"), -0.5, 0.9);
// melting cap of snow sliding over forehead
poly(bez([282, 356], [300, 282], [420, 262], [492, 330]).concat(
     bez([492, 330], [470, 386], [452, 356], [438, 402]).slice(1),
     bez([438, 402], [420, 362], [398, 388], [378, 348]).slice(1),
     bez([378, 348], [350, 392], [322, 360], [300, 396]).slice(1),
     bez([300, 396], [282, 384], [282, 356], [282, 356]).slice(1)),
     (x, y) => mix(hex("#ffffff"), hex("#d8f2ff"), clamp((y - 270) / 140, 0, 1)));
drip(452, 392, 58, 13, hex("#eaf8ff"));
drip(316, 388, 44, 11, hex("#eaf8ff"));
drip(496, 430, 74, 12, hex("#dff4ff"), 0.95);
drip(272, 452, 64, 11, hex("#dff4ff"), 0.95);
// paper vendor hat, tilted, wilting
poly([[318, 300], [452, 268], [438, 330], [330, 356]], hex("#ffffff"));
poly([[318, 300], [452, 268], [448, 292], [322, 324]], hex("#ff5964"));
polyStroke([[318, 300], [452, 268], [438, 330], [330, 356]], 6, INK, 0.8);
drip(444, 326, 40, 9, hex("#ffffff"));
// tiny cocktail umbrella held over head (the joke prop) drawn before arm
capsule(238, 470, 282, 292, 7, hex("#7f4f24"));
poly(bez([168, 312], [216, 228], [336, 218], [396, 292]).concat([[342, 282], [284, 306], [226, 288]]), hex("#4cc9f0"));
poly(bez([226, 288], [248, 240], [284, 232], [284, 306]).concat([[254, 294]]), hex("#ffffff"), 0.95);
polyStroke(bez([168, 312], [216, 228], [336, 218], [396, 292]), 6, hex("#0077b6"), 0.7, false);
capsule(284, 234, 284, 206, 6, hex("#7f4f24")); circ(284, 200, 9, hex("#ff5964"));
// face: brave grin, one eye winking, raised brows
ellipse(336, 404, 18, 23, hex("#212529")); circ(343, 395, 6.5, hex("#ffffff"));
strokePath(bez([424, 398], [440, 410], [458, 410], [472, 396]), 10, hex("#212529")); // wink
strokePath(bez([308, 366], [334, 350], [360, 352], [374, 366]), 10, hex("#343a40")); // brave brow
strokePath(bez([418, 362], [442, 346], [466, 350], [480, 364]), 10, hex("#343a40"));
// carrot nose, drooping at the tip, rooted at face centre
poly(bez([378, 420], [442, 414], [498, 434], [528, 476]).concat(
     bez([528, 476], [490, 462], [432, 452], [380, 446]).slice(1)), hex("#ff7b00"));
ellipse(384, 433, 13, 15, hex("#ff7b00"));
polyStroke(bez([448, 424], [452, 438], [452, 448], [450, 456]), 5, hex("#d95d00"), 0.8, false);
polyStroke(bez([486, 442], [490, 454], [494, 462], [496, 470]), 5, hex("#d95d00"), 0.8, false);
drip(522, 468, 36, 9, hex("#ffb703"), 0.95);
// big open grin with teeth, low and wide so it reads at thumbnail size
poly(bez([318, 448], [344, 548], [450, 550], [476, 444]).concat(
     bez([476, 444], [424, 476], [368, 476], [318, 448]).slice(1)), hex("#7f1d2d"));
poly(bez([332, 456], [380, 492], [428, 492], [462, 452]).concat(
     bez([462, 452], [422, 468], [374, 468], [332, 456]).slice(1)), hex("#ffffff"));
capsule(397, 466, 397, 484, 4, hex("#ced4da"));
ellipse(400, 502, 30, 12, hex("#ff8fab"));
// cheeks, clear of the grin and the carrot tip
ellipse(296, 444, 26, 16, hex("#ff8fab"), 0, 0.8);
ellipse(502, 428, 22, 15, hex("#ff8fab"), 0, 0.65);
// sweat / melt droplets flying
for (const [dx, dy, dl] of [[258, 380, 30], [522, 356, 36], [548, 420, 28], [240, 448, 24]]) drip(dx, dy, dl, 9, hex("#7fd4f7"), 0.95);
// stick arms: left up holding umbrella, right offering a cone
capsule(272, 580, 238, 470, 15, hex("#7f4f24"));
capsule(244, 502, 206, 478, 9, hex("#7f4f24")); capsule(242, 494, 214, 452, 9, hex("#7f4f24"));
capsule(512, 590, 618, 520, 15, hex("#7f4f24"));
capsule(600, 532, 642, 560, 9, hex("#7f4f24")); capsule(606, 524, 652, 522, 9, hex("#7f4f24"));
// offered cone in right hand, melting
poly([[618, 512], [664, 512], [641, 582]], hex("#e8a94e"));
polyStroke([[626, 530], [656, 530]], 4, hex("#b8772e"), 0.8, false);
circ(641, 494, 30, hex("#95d5b2")); circ(622, 508, 17, hex("#ff8fab")); circ(660, 508, 17, hex("#ffd166"));
drip(624, 516, 44, 9, hex("#95d5b2")); drip(656, 516, 34, 8, hex("#ffd166"));
circ(641, 464, 9, hex("#e63946"));
// body melt streaks over apron edges + base drips
drip(262, 640, 92, 14, hex("#eaf8ff"), 0.95);
drip(528, 660, 80, 13, hex("#eaf8ff"), 0.95);
drip(300, 846, 40, 12, hex("#dff4ff"));
drip(486, 850, 36, 11, hex("#dff4ff"));

// ---------- crab customer, bottom right ----------
ellipse(884, 946, 86, 16, hex("#d98e3b"), 0, 0.45);
ellipse(884, 916, 66, 42, (x, y) => mix(hex("#ff9770"), hex("#e63946"), clamp((y - 880) / 80, 0, 1)));
ellipseStroke(884, 916, 66, 42, 6, INK, 0, 0.75);
for (const s of [-1, 1]) {
  capsule(884 + s * 44, 942, 884 + s * 92, 962, 11, hex("#d90429"));
  capsule(884 + s * 50, 926, 884 + s * 100, 930, 11, hex("#d90429"));
  // claws
  circ(884 + s * 84, 862, 27, hex("#ff5964"));
  poly([[884 + s * 84, 862], [884 + s * 118, 838], [884 + s * 112, 874]], hex("#ffd9de"));
  capsule(884 + s * 56, 896, 884 + s * 80, 872, 13, hex("#e63946"));
}
// eyes on stalks + sunglasses pushed up
capsule(862, 884, 856, 848, 8, hex("#d90429")); capsule(906, 884, 912, 848, 8, hex("#d90429"));
circ(856, 842, 15, hex("#ffffff")); circ(912, 842, 15, hex("#ffffff"));
circ(852, 838, 7, hex("#212529")); circ(908, 838, 7, hex("#212529"));
strokePath(bez([862, 922], [878, 936], [896, 936], [908, 920]), 7, hex("#7f1d2d"));
ellipse(846, 916, 15, 10, hex("#ffb3c1"), 0, 0.9); ellipse(924, 916, 15, 10, hex("#ffb3c1"), 0, 0.9);
// coin in claw
circ(790, 838, 19, hex("#ffd60a")); ellipseStroke(790, 838, 19, 19, 5, hex("#e07b00"), 0, 0.8);
circ(790, 838, 9, hex("#ffe45e"));

// ---------- foreground props ----------
circ(120, 946, 52, hex("#ffffff"));
poly(bez([120, 894], [86, 930], [86, 962], [120, 998]).concat(bez([120, 998], [100, 960], [100, 928], [120, 894]).slice(1)), hex("#ff5964"));
poly(bez([120, 894], [154, 930], [154, 962], [120, 998]).concat(bez([120, 998], [140, 960], [140, 928], [120, 894]).slice(1)), hex("#4cc9f0"));
ellipseStroke(120, 946, 52, 52, 6, INK, 0, 0.7);
circ(120, 906, 11, hex("#ffd166"));
// bucket + spade
poly([[196, 928], [258, 928], [248, 992], [206, 992]], hex("#ffd166"));
polyStroke([[196, 928], [258, 928], [248, 992], [206, 992]], 6, INK, 0.7);
ellipse(227, 928, 31, 10, hex("#f7c873"));
capsule(268, 986, 300, 934, 10, hex("#2a9d8f"));
poly([[288, 936], [322, 922], [330, 954], [300, 962]], hex("#2a9d8f"));
// starfish + shells
{
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 17 : 40;
    pts.push([660 + Math.cos(a) * r, 962 + Math.sin(a) * r * 0.82]);
  }
  poly(pts, hex("#ff9770")); polyStroke(pts, 5, hex("#e07b00"), 0.7);
  circ(660, 962, 7, hex("#ffe5d9"));
}
for (const [shx, shy, c] of [[560, 972, "#ffb3c1"], [96, 862, "#e0aaff"], [716, 990, "#caf0f8"]]) {
  ellipse(shx, shy, 24, 17, hex(c));
  for (let i = -2; i <= 2; i++) capsule(shx, shy + 14, shx + i * 10, shy - 12, 4, hex("#ffffff"), 0.65);
}
// drip trail footprints toward cart
for (let i = 0; i < 5; i++) ellipse(560 + i * 26, 918 + (i % 2) * 16, 15, 7, hex("#8fd8f7"), 0.2, 0.8);

// ---------- downsample + PNG ----------
const raw = Buffer.alloc((OUT * 3 + 1) * OUT);
for (let y = 0; y < OUT; y++) {
  const row = y * (OUT * 3 + 1); raw[row] = 0;
  for (let x = 0; x < OUT; x++) {
    for (let ch = 0; ch < 3; ch++) {
      let v = 0;
      for (let dy = 0; dy < S; dy++) for (let dx = 0; dx < S; dx++)
        v += buf[((y * S + dy) * W + x * S + dx) * 3 + ch];
      raw[row + 1 + x * 3 + ch] = clamp(Math.round(v / (S * S)), 0, 255);
    }
  }
}
const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  let crc = -1;
  for (const b of body) crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8);
  const tail = Buffer.alloc(4); tail.writeUInt32BE((crc ^ -1) >>> 0);
  return Buffer.concat([len, body, tail]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(OUT, 0); ihdr.writeUInt32BE(OUT, 4);
ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);
const dir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "entry.png"), png);
console.log("entry.png", png.length, "bytes");

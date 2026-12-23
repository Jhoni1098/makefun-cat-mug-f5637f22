// The Cat Clearly Did Not Knock Over That Mug
// A hand-rolled rasterizer (Node stdlib only): shapes are painted into a
// 2x supersampled buffer, downsampled to 1024x1024, and encoded as PNG
// with our own chunk writer (zlib deflate + CRC32).
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = 1024;
const SS = 2;                 // supersampling factor for clean edges
const W = OUT * SS;
const buf = new Uint8ClampedArray(W * W * 4);

type RGBA = [number, number, number, number];
const C = (hex: string, a = 1): RGBA => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
  a,
];

function blend(x: number, y: number, col: RGBA) {
  if (x < 0 || y < 0 || x >= W || y >= W) return;
  const i = (y * W + x) * 4;
  const a = col[3];
  buf[i] = col[0] * a + buf[i] * (1 - a);
  buf[i + 1] = col[1] * a + buf[i + 1] * (1 - a);
  buf[i + 2] = col[2] * a + buf[i + 2] * (1 - a);
  buf[i + 3] = 255;
}

// ---- primitives (all coordinates in 1024-space) ----
function ellipse(cx: number, cy: number, rx: number, ry: number, col: RGBA, rot = 0) {
  const R = Math.max(rx, ry) + 2;
  const cos = Math.cos(rot), sin = Math.sin(rot);
  for (let y = Math.floor((cy - R) * SS); y <= (cy + R) * SS; y++) {
    for (let x = Math.floor((cx - R) * SS); x <= (cx + R) * SS; x++) {
      const dx = x / SS - cx, dy = y / SS - cy;
      const u = (dx * cos + dy * sin) / rx;
      const v = (-dx * sin + dy * cos) / ry;
      if (u * u + v * v <= 1) blend(x, y, col);
    }
  }
}
// outlined ellipse: dark shell first, fill inside
function oellipse(cx: number, cy: number, rx: number, ry: number, fill: RGBA, line: RGBA, lw = 7, rot = 0) {
  ellipse(cx, cy, rx + lw / 2, ry + lw / 2, line, rot);
  ellipse(cx, cy, rx - lw / 2, ry - lw / 2, fill, rot);
}
function capsule(x1: number, y1: number, x2: number, y2: number, r: number, col: RGBA) {
  const minx = Math.min(x1, x2) - r - 2, maxx = Math.max(x1, x2) + r + 2;
  const miny = Math.min(y1, y2) - r - 2, maxy = Math.max(y1, y2) + r + 2;
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy || 1;
  for (let y = Math.floor(miny * SS); y <= maxy * SS; y++) {
    for (let x = Math.floor(minx * SS); x <= maxx * SS; x++) {
      const px = x / SS, py = y / SS;
      let t = ((px - x1) * dx + (py - y1) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const ex = px - (x1 + t * dx), ey = py - (y1 + t * dy);
      if (ex * ex + ey * ey <= r * r) blend(x, y, col);
    }
  }
}
function polygon(pts: [number, number][], col: RGBA) {
  const ys = pts.map((p) => p[1]);
  const miny = Math.floor(Math.min(...ys) * SS), maxy = Math.ceil(Math.max(...ys) * SS);
  for (let y = miny; y <= maxy; y++) {
    const py = y / SS;
    const nodes: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[(i + 1) % pts.length];
      if ((y1 <= py && y2 > py) || (y2 <= py && y1 > py)) {
        nodes.push(x1 + ((py - y1) / (y2 - y1)) * (x2 - x1));
      }
    }
    nodes.sort((a, b) => a - b);
    for (let n = 0; n + 1 < nodes.length; n += 2) {
      for (let x = Math.ceil(nodes[n] * SS); x <= nodes[n + 1] * SS; x++) blend(x, y, col);
    }
  }
}
function strokePoly(pts: [number, number][], r: number, col: RGBA, close = true) {
  const n = close ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    capsule(a[0], a[1], b[0], b[1], r, col);
  }
}
// thick quadratic bezier
function qbez(p0: [number, number], p1: [number, number], p2: [number, number], r: number, col: RGBA) {
  let prev = p0;
  for (let i = 1; i <= 40; i++) {
    const t = i / 40, s = 1 - t;
    const pt: [number, number] = [
      s * s * p0[0] + 2 * s * t * p1[0] + t * t * p2[0],
      s * s * p0[1] + 2 * s * t * p1[1] + t * t * p2[1],
    ];
    capsule(prev[0], prev[1], pt[0], pt[1], r, col);
    prev = pt;
  }
}
// arc of an ellipse ring (angles in radians, y down)
function arc(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, r: number, col: RGBA) {
  let prev: [number, number] = [cx + rx * Math.cos(a0), cy + ry * Math.sin(a0)];
  const steps = 48;
  for (let i = 1; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    const pt: [number, number] = [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
    capsule(prev[0], prev[1], pt[0], pt[1], r, col);
    prev = pt;
  }
}
function rrect(x: number, y: number, w: number, h: number, r: number, col: RGBA) {
  polygon([[x + r, y], [x + w - r, y], [x + w, y + r], [x + w, y + h - r],
           [x + w - r, y + h], [x + r, y + h], [x, y + h - r], [x, y + r]], col);
  ellipse(x + r, y + r, r, r, col); ellipse(x + w - r, y + r, r, r, col);
  ellipse(x + r, y + h - r, r, r, col); ellipse(x + w - r, y + h - r, r, r, col);
}

// ---- palette ----
const INK = C("#4a2c1a");          // warm dark outline
const FUR = C("#f59a3c");          // orange tabby
const FUR_D = C("#d9761f");        // stripes / shade
const FUR_L = C("#ffb75e");
const CREAM = C("#fff1dc");
const PINK = C("#f49ac1");
const COFFEE = C("#4b2410");
const COFFEE_L = C("#7a3f1c");

// ---- room: warm wall over a wooden table ----
for (let y = 0; y < W; y++) {
  const t = y / W;
  const col: RGBA = t < 0.66
    ? [255 - 28 * t, 232 - 40 * t, 196 - 46 * t, 1]          // cream wall
    : [196 - 60 * (t - 0.66), 132 - 44 * (t - 0.66), 78 - 30 * (t - 0.66), 1]; // table
  for (let x = 0; x < W; x++) blend(x, y, col);
}
// wallpaper dots, faint
for (let gy = 46; gy < 660; gy += 92)
  for (let gx = 46 + ((gy / 92) % 2) * 46; gx < 1024; gx += 92)
    ellipse(gx, gy, 7, 7, C("#e8b478", 0.35));
// table edge + plank seams
polygon([[0, 676], [1024, 676], [1024, 694], [0, 694]], C("#8a5527"));
for (const [y, a] of [[770, 0.35], [862, 0.4], [952, 0.45]] as const)
  capsule(-10, y, 1034, y + 14, 3, C("#7c4a20", a));
for (let i = 0; i < 26; i++) { // wood grain ticks
  const gx = (i * 173) % 1000 + 12, gy = 716 + ((i * 97) % 280);
  capsule(gx, gy, gx + 46 + (i % 5) * 14, gy + 3, 2.2, C("#8a5527", 0.3));
}
// sunlight wash from upper left
polygon([[0, 0], [520, 0], [180, 1024], [0, 1024]], C("#fff3c4", 0.16));
// crooked picture frame (something else got knocked too)
{
  const cx = 836, cy = 250, ang = 0.16;
  const rot = (x: number, y: number): [number, number] => [
    cx + x * Math.cos(ang) - y * Math.sin(ang),
    cy + x * Math.sin(ang) + y * Math.cos(ang),
  ];
  const outer: [number, number][] = [rot(-118, -88), rot(118, -88), rot(118, 88), rot(-118, 88)];
  const inner: [number, number][] = [rot(-94, -64), rot(94, -64), rot(94, 64), rot(-94, 64)];
  polygon(outer, C("#9c5a2e")); strokePoly(outer, 5, INK);
  polygon(inner, C("#bfe3ea"));
  const [fx, fy] = rot(-6, 4);
  ellipse(fx, fy, 52, 30, C("#4f9db8"), ang);                       // fish body
  polygon([rot(42, 4), rot(78, -26), rot(78, 34)], C("#4f9db8"));  // tail
  const [ex, ey] = rot(-34, -6);
  ellipse(ex, ey, 6, 6, C("#17323c"));
}

// ---- coffee puddle (under everything on the table) ----
ellipse(790, 940, 238, 58, C("#000000", 0.18));                    // soft shadow
for (const [x, y, rx, ry] of [
  [806, 932, 212, 52], [660, 916, 96, 34], [930, 910, 88, 36],
  [742, 958, 150, 40], [884, 956, 118, 34], [596, 938, 56, 20],
] as const) ellipse(x, y, rx, ry, COFFEE);
for (const [x, y, rx, ry] of [
  [780, 924, 150, 30], [900, 938, 76, 20], [664, 910, 54, 14],
] as const) ellipse(x, y, rx, ry, COFFEE_L, -0.04);
// glossy highlights + swirls
arc(790, 930, 120, 26, Math.PI * 1.08, Math.PI * 1.55, 5, C("#c98a4b", 0.8));
arc(880, 946, 62, 14, Math.PI * 1.1, Math.PI * 1.7, 4, C("#c98a4b", 0.7));
ellipse(716, 918, 34, 7, C("#e8b478", 0.75), -0.1);
// splash droplets
for (const [x, y, r] of [
  [560, 884, 10], [612, 862, 7], [980, 866, 11], [1010, 916, 8],
  [948, 828, 7], [540, 936, 8], [700, 856, 6], [1016, 976, 9],
] as const) ellipse(x, y, r, r * 0.82, COFFEE);
// guilty paw-print trail from the puddle toward the cat
for (const [x, y, s] of [[586, 982, 0.95], [492, 992, 0.85], [404, 984, 0.75]] as const) {
  ellipse(x, y, 15 * s, 12 * s, C("#5d2f14", 0.85), -0.4);
  for (const [dx, dy] of [[-16, -12], [0, -17], [16, -12]] as const)
    ellipse(x + dx * s, y + dy * s, 6 * s, 8 * s, C("#5d2f14", 0.85), dx * 0.02);
}

// ---- the cat ----
ellipse(384, 952, 252, 46, C("#000000", 0.2));                     // shadow
// tail curled around the front, striped tip
qbez([548, 880], [660, 952], [452, 972], 40, INK);
qbez([548, 880], [660, 952], [452, 972], 33, FUR);
for (const [x1, y1, x2, y2] of [[596, 916, 584, 956], [540, 940, 534, 978], [488, 950, 488, 986]] as const)
  capsule(x1, y1, x2, y2, 9, FUR_D);
// body
oellipse(384, 716, 212, 238, FUR, INK, 9);
ellipse(384, 786, 128, 162, CREAM);                                // belly
// haunches + back paws
oellipse(196, 876, 92, 82, FUR, INK, 8, 0.3);
oellipse(572, 876, 92, 82, FUR, INK, 8, -0.3);
oellipse(216, 946, 74, 34, CREAM, INK, 7);
oellipse(552, 946, 74, 34, CREAM, INK, 7);
for (const x of [196, 236, 532, 572]) capsule(x, 926, x, 950, 4, INK); // toe lines
// body stripes
for (const [x1, y1, x2, y2] of [
  [196, 640, 252, 664], [188, 716, 246, 730], [576, 640, 520, 664], [584, 716, 526, 730],
] as const) capsule(x1, y1, x2, y2, 11, FUR_D);
// raised left paw: the universal "wasn't me" gesture
capsule(252, 668, 156, 540, 52, INK);
capsule(252, 668, 156, 540, 44, FUR);
oellipse(140, 500, 58, 66, CREAM, INK, 8, -0.25);
ellipse(140, 522, 24, 19, PINK, -0.25);                             // main pad
for (const [x, y] of [[104, 472], [134, 458], [166, 468]] as const)
  ellipse(x, y, 12, 15, PINK, (x - 140) * 0.01);                    // toe beans
// right arm stretched out toward the mug, elbow bent (the paw itself is
// painted after the mug so it sits visibly ON the scene of the crime)
capsule(528, 696, 604, 786, 50, INK);
capsule(604, 786, 660, 858, 46, INK);
capsule(528, 696, 604, 786, 42, FUR);
capsule(604, 786, 660, 858, 38, FUR);
// ears
for (const s of [-1, 1]) {
  const bx = 384 + s * 150;
  polygon([[bx - s * 96, 300], [bx + s * 30, 92], [bx + s * 118, 268]], FUR);
  strokePoly([[bx - s * 96, 300], [bx + s * 30, 92], [bx + s * 118, 268]], 6, INK);
  polygon([[bx - s * 48, 272], [bx + s * 26, 150], [bx + s * 74, 252]], PINK);
}
// head
oellipse(384, 392, 238, 210, FUR, INK, 9);
// cheek fluff
for (const s of [-1, 1])
  polygon([[384 + s * 196, 452], [384 + s * 262, 500], [384 + s * 188, 532]], FUR);
// forehead stripes
for (const [x, lean] of [[318, -14], [384, 0], [450, 14]] as const)
  capsule(x, 196, x + lean, 262, 12, FUR_D);
capsule(238, 300, 292, 322, 10, FUR_D);
capsule(530, 300, 476, 322, 10, FUR_D);
// muzzle
ellipse(384, 502, 118, 76, CREAM);
// huge innocent eyes, looking up and AWAY from the mug
for (const s of [-1, 1]) {
  const ex = 384 + s * 96;
  oellipse(ex, 398, 64, 82, C("#ffffff"), INK, 7);
  ellipse(ex + 26, 366, 34, 44, C("#3f9e63"));                      // iris, up-right
  ellipse(ex + 30, 362, 17, 27, C("#1c1c22"));                      // pupil
  ellipse(ex + 18, 342, 11, 14, C("#ffffff"));                      // sparkle
  ellipse(ex + 42, 384, 5, 7, C("#ffffff", 0.9));
  arc(ex, 392, 68, 86, Math.PI * 1.12, Math.PI * 1.88, 6, INK);     // upper lid line
  // raised worried brows
  arc(ex + 6, 292, 52, 30, Math.PI * 1.15, Math.PI * 1.85, 7, INK);
}
// nose + tiny flat "who, me?" mouth
polygon([[362, 472], [406, 472], [384, 496]], C("#e86a92"));
strokePoly([[362, 472], [406, 472], [384, 496]], 4, INK);
capsule(384, 496, 384, 514, 5, INK);
arc(362, 508, 22, 15, Math.PI * 0.08, Math.PI * 0.92, 5, INK);
arc(406, 508, 22, 15, Math.PI * 0.08, Math.PI * 0.92, 5, INK);
// blush
ellipse(232, 486, 40, 20, C("#f49ac1", 0.45), -0.15);
ellipse(536, 486, 40, 20, C("#f49ac1", 0.45), 0.15);
// whiskers
for (const s of [-1, 1])
  for (const [dy, lift] of [[-16, -26], [4, 2], [24, 30]] as const)
    qbez([384 + s * 92, 492 + dy], [384 + s * 190, 486 + dy + lift * 0.4],
         [384 + s * 268, 478 + dy + lift], 3.4, C("#fff8ec", 0.95));

// ---- the tipped mug, lying on its side, coffee still pouring out ----
// handle sticking up behind the body
arc(742, 742, 62, 74, Math.PI * 0.95, Math.PI * 2.05, 17, INK);
arc(742, 742, 62, 74, Math.PI * 0.95, Math.PI * 2.05, 11, C("#c93b3b"));
// body: a lying cylinder, base at left, open mouth at right
polygon([[700, 726], [884, 706], [884, 906], [700, 892]], C("#e04a4a"));
strokePoly([[700, 726], [884, 706], [884, 906], [700, 892]], 6, INK);
ellipse(700, 809, 30, 84, C("#c93b3b"));                            // base disc
arc(700, 809, 30, 84, Math.PI * 0.5, Math.PI * 1.5, 5, INK);
polygon([[716, 742], [884, 724], [884, 770], [716, 784]], C("#f2766b")); // top light
polygon([[716, 856], [884, 866], [884, 906], [716, 892]], C("#b62f2f")); // shade
// white band + paw emblem on the mug
polygon([[764, 718], [812, 714], [812, 900], [764, 898]], C("#fff4e6"));
ellipse(788, 820, 17, 14, C("#e04a4a"));
for (const [dx, dy] of [[-19, -18], [0, -23], [19, -18]] as const)
  ellipse(788 + dx, 820 + dy, 7, 9, C("#e04a4a"));
// open mouth: rim, dark coffee inside, a tongue of coffee spilling out
oellipse(884, 806, 46, 102, C("#fff4e6"), INK, 7);
ellipse(888, 806, 34, 88, COFFEE);
ellipse(894, 768, 16, 34, COFFEE_L, 0.1);
polygon([[892, 852], [946, 902], [922, 936], [884, 896]], COFFEE);  // pour
ellipse(930, 924, 30, 12, COFFEE);
// steam curls rising off the spill (it JUST happened)
for (const [x, y] of [[836, 640], [912, 612]] as const) {
  qbez([x, y + 58], [x - 26, y + 26], [x, y], 6, C("#ffffff", 0.55));
  qbez([x, y], [x + 24, y - 26], [x + 2, y - 52], 5, C("#ffffff", 0.4));
}

// the guilty paw, in front of the mug, still wet with coffee
oellipse(676, 874, 58, 46, CREAM, INK, 8, 0.5);
ellipse(700, 896, 15, 11, COFFEE);                                  // coffee on the paw!
ellipse(658, 902, 9, 7, COFFEE);
ellipse(716, 936, 7, 11, COFFEE);                                   // drip about to fall
capsule(716, 908, 716, 928, 3.4, COFFEE);
// one nervous sweat drop flying off the temple: totally calm, obviously
polygon([[648, 262], [626, 312], [670, 312]], C("#7ec8e3"));
ellipse(648, 314, 23, 20, C("#7ec8e3"));
ellipse(640, 306, 7, 10, C("#ffffff", 0.85), -0.3);

// ---- speech bubble: the official statement ----
rrect(592, 50, 402, 126, 46, INK);
rrect(600, 58, 386, 110, 40, C("#ffffff"));
polygon([[668, 168], [708, 168], [622, 252]], C("#ffffff"));       // tail toward cat
capsule(668, 170, 622, 252, 5, INK);
capsule(708, 170, 622, 252, 5, INK);
// tiny 5x7 bitmap font for "wasn't me."
const FONT: Record<string, string[]> = {
  w: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  a: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  s: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  n: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  "'": ["00100", "00100", "01000", "00000", "00000", "00000", "00000"],
  t: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  m: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  e: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
};
{
  const text = "wasn't me.";
  const px = 6.4, gap = 4;
  const tw = text.length * (5 * px + gap) - gap;
  let x = 793 - tw / 2;
  const y0 = 113 - (7 * px) / 2;
  for (const ch of text) {
    const glyph = FONT[ch];
    for (let r = 0; r < 7; r++)
      for (let c = 0; c < 5; c++)
        if (glyph[r][c] === "1") rrect(x + c * px, y0 + r * px, px - 0.7, px - 0.7, 2, INK);
    x += 5 * px + gap;
  }
}

// ---- downsample 2x -> 1024 and encode PNG ----
const raw = Buffer.alloc(OUT * (OUT * 3 + 1));
for (let y = 0; y < OUT; y++) {
  const row = y * (OUT * 3 + 1);
  raw[row] = 0; // filter: none
  for (let x = 0; x < OUT; x++) {
    let r = 0, g = 0, b = 0;
    for (let dy = 0; dy < SS; dy++)
      for (let dx = 0; dx < SS; dx++) {
        const i = ((y * SS + dy) * W + x * SS + dx) * 4;
        r += buf[i]; g += buf[i + 1]; b += buf[i + 2];
      }
    const o = row + 1 + x * 3, n = SS * SS;
    raw[o] = r / n; raw[o + 1] = g / n; raw[o + 2] = b / n;
  }
}
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(OUT, 0); ihdr.writeUInt32BE(OUT, 4);
ihdr[8] = 8; ihdr[9] = 2; // 8-bit truecolor
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "entry.png"), png);
console.log(`wrote ${join(outDir, "entry.png")} (${png.length} bytes, ${OUT}x${OUT})`);

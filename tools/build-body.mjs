/**
 * Builds assets/body.bin, the figure on the Fitness page, from tools/body-shapes.mjs: node tools/build-body.mjs
 * The shapes are blended into one distance field, and surface nets turn that into a mesh.
 * File: uint32 vertex count, uint32 index count, then per vertex 3 × int16 position (0.1 mm), int8 × 3 normal,
 * uint8 muscle number, uint8 distance from the muscle's edge, 1 byte of padding; then uint16 indices.
 */
import { writeFileSync } from 'node:fs';
import { MUSCLES } from '../js/core/muscles.js';
import { BASE, SHAPES } from './body-shapes.mjs';

const STEP = 0.0092;
const MIN = [-0.42, -0.02, -0.17];
const MAX = [0.42, 1.83, 0.2];
const BASE_K = 0.028; // skin to skin
const SEAM_K = 0.014; // muscle to muscle
const SKIN_K = 0.024; // muscle to skin
const REACH = 0.011; // a muscle still covers skin this close to it
const GROOVE = { depth: 0.0042, width: 0.011 }; // cut where two muscles meet
const EDGE_FULL = 0.012;

const matrix = ([rx, ry, rz] = [0, 0, 0]) => {
  const [a, b, c] = [rx, ry, rz].map((d) => (d * Math.PI) / 180);
  const [sa, ca, sb, cb, sc, cc] = [Math.sin(a), Math.cos(a), Math.sin(b), Math.cos(b), Math.sin(c), Math.cos(c)];
  return [cb * cc, sa * sb * cc - ca * sc, ca * sb * cc + sa * sc, cb * sc, sa * sb * sc + ca * cc, ca * sb * sc - sa * cc, -sb, sa * cb, ca * cb];
};
function field(shape) {
  if (shape.c) {
    const { c, r } = shape;
    const m = matrix(shape.turn ?? undefined);
    return (x, y, z) => {
      const [dx, dy, dz] = [x - c[0], y - c[1], z - c[2]];
      const px = (m[0] * dx + m[3] * dy + m[6] * dz) / r[0];
      const py = (m[1] * dx + m[4] * dy + m[7] * dz) / r[1];
      const pz = (m[2] * dx + m[5] * dy + m[8] * dz) / r[2];
      const k0 = Math.hypot(px, py, pz);
      const k1 = Math.hypot(px / r[0], py / r[1], pz / r[2]);
      return k1 ? (k0 * (k0 - 1)) / k1 : -Math.min(...r);
    };
  }
  const { a, b, ra, rb } = shape;
  const ab = b.map((v, i) => v - a[i]);
  const len = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
  return (x, y, z) => {
    const [dx, dy, dz] = [x - a[0], y - a[1], z - a[2]];
    const t = Math.max(0, Math.min(1, (dx * ab[0] + dy * ab[1] + dz * ab[2]) / len));
    const r = (ra + (rb - ra) * t) * (shape.belly ? 0.5 + 0.5 * Math.sin(Math.PI * (0.1 + 0.8 * t)) : 1);
    return Math.hypot(dx - ab[0] * t, dy - ab[1] * t, dz - ab[2] * t) - r;
  };
}
const melt = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };

const base = BASE.map((s) => ({ f: field(s), k: s.k ?? BASE_K }));
const heads = MUSCLES.flatMap((m) => SHAPES[m.key].map((s) => ({ f: field(s), id: m.index })));

function sample(x, y, z) {
  const ax = Math.abs(x);
  let skin = 1;
  for (const { f, k } of base) skin = melt(skin, f(ax, y, z), k);
  let [flesh, first, id] = [1, 1, 0];
  const nearest = new Float32Array(MUSCLES.length + 1).fill(1);
  let sister = 1; // the next head of the same muscle
  for (const head of heads) {
    const d = head.f(ax, y, z);
    if (d < first) { sister = head.id === id ? first : nearest[head.id]; first = d; id = head.id; } else if (head.id === id && d < sister) sister = d;
    if (d < nearest[head.id]) nearest[head.id] = d;
    flesh = melt(flesh, d, SEAM_K);
  }
  // The two sides meet in the middle, so the other side's muscle counts as a neighbour there.
  let other = 1;
  for (let i = 1; i < nearest.length; i++) if (i !== id && nearest[i] < other) other = nearest[i];
  // Heads of one muscle are parted by a finer line than two muscles are.
  const gap = Math.min(other - first, (sister - first) * 1.7 + 0.0025, Math.abs(first) < 0.03 ? ax * 2 : 1);
  const t = Math.max(0, 1 - gap / GROOVE.width);
  const near = Math.max(0, Math.min(1, (REACH + 0.006 - first) / 0.012));
  return { d: melt(skin, flesh, SKIN_K) + GROOVE.depth * t * t * near, id: first < REACH ? id : 0, edge: Math.max(0, Math.min(gap, REACH - first)) };
}
const dist = (x, y, z) => sample(x, y, z).d;

const n = MIN.map((lo, i) => Math.ceil((MAX[i] - lo) / STEP) + 1);
const at = (i, j, k) => i + n[0] * (j + n[1] * k);
const grid = new Float32Array(n[0] * n[1] * n[2]);
for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) grid[at(i, j, k)] = dist(MIN[0] + i * STEP, MIN[1] + j * STEP, MIN[2] + k * STEP);

const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
const corner = (c) => [c & 1, (c >> 1) & 1, (c >> 2) & 1];
const vertexAt = new Int32Array(grid.length).fill(-1);
const points = [];
for (let k = 0; k < n[2] - 1; k++) for (let j = 0; j < n[1] - 1; j++) for (let i = 0; i < n[0] - 1; i++) {
  const v = Array.from({ length: 8 }, (_, c) => { const [a, b, d] = corner(c); return grid[at(i + a, j + b, k + d)]; });
  if (v.every((x) => x > 0) || v.every((x) => x <= 0)) continue;
  const sum = [0, 0, 0];
  let count = 0;
  for (const [p, q] of EDGES) {
    if ((v[p] > 0) === (v[q] > 0)) continue;
    const t = v[p] / (v[p] - v[q]);
    const [cp, cq] = [corner(p), corner(q)];
    for (let a = 0; a < 3; a++) sum[a] += cp[a] + (cq[a] - cp[a]) * t;
    count += 1;
  }
  vertexAt[at(i, j, k)] = points.length;
  points.push([i, j, k].map((c, a) => MIN[a] + (c + sum[a] / count) * STEP));
}
const normalAt = ([x, y, z], e = 0.002) => {
  const g = [dist(x + e, y, z) - dist(x - e, y, z), dist(x, y + e, z) - dist(x, y - e, z), dist(x, y, z + e) - dist(x, y, z - e)];
  const l = Math.hypot(...g) || 1;
  return g.map((v) => v / l);
};
// Slide each vertex onto the true surface, so a coarse grid still looks smooth.
for (const p of points) for (let pass = 0; pass < 2; pass++) { const [d, m] = [dist(...p), normalAt(p)]; for (let a = 0; a < 3; a++) p[a] -= m[a] * Math.max(-STEP / 2, Math.min(STEP / 2, d)); }

const faces = [];
const quad = (a, b, c, d, flip) => { if ([a, b, c, d].includes(-1)) return; faces.push(...(flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d])); };
for (let k = 1; k < n[2] - 1; k++) for (let j = 1; j < n[1] - 1; j++) for (let i = 1; i < n[0] - 1; i++) {
  const here = grid[at(i, j, k)] <= 0;
  const cell = (a, b, c) => vertexAt[at(i - a, j - b, k - c)];
  if (here !== grid[at(i + 1, j, k)] <= 0) quad(cell(0, 1, 1), cell(0, 0, 1), cell(0, 0, 0), cell(0, 1, 0), !here);
  if (here !== grid[at(i, j + 1, k)] <= 0) quad(cell(1, 0, 1), cell(1, 0, 0), cell(0, 0, 0), cell(0, 0, 1), !here);
  if (here !== grid[at(i, j, k + 1)] <= 0) quad(cell(1, 1, 0), cell(0, 1, 0), cell(0, 0, 0), cell(1, 0, 0), !here);
}
if (points.length > 65535) throw new Error(`${points.length} vertices do not fit 16-bit indices; raise STEP`);

const out = Buffer.alloc(8 + points.length * 12 + faces.length * 2);
out.writeUInt32LE(points.length, 0);
out.writeUInt32LE(faces.length, 4);
points.forEach((p, i) => {
  const o = 8 + i * 12;
  const s = sample(...p);
  p.forEach((v, a) => out.writeInt16LE(Math.round(v * 10000), o + a * 2));
  normalAt(p).forEach((v, a) => out.writeInt8(Math.round(v * 127), o + 6 + a));
  out.writeUInt8(s.id, o + 9);
  out.writeUInt8(Math.round(255 * Math.min(1, s.edge / EDGE_FULL)), o + 10);
});
faces.forEach((f, i) => out.writeUInt16LE(f, 8 + points.length * 12 + i * 2));
writeFileSync(new URL('../assets/body.bin', import.meta.url), out);
console.log(`${points.length} vertices, ${faces.length / 3} triangles, ${Math.round(out.length / 1024)} KB`);

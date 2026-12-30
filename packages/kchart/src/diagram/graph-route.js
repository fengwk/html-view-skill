import { flowOutlineName, shapeOutline, shapeGlyphBox, outlinePort } from './shapes.js';

export const TRACK_GAP = 12;
export const TRACK_CLEAR = 8;
export const STRAIGHTEN_GAP = 24;
// Two parallel runs at <= 4px read as one line (checkScene flags <= 4px), so require > 4.05px.
const EDGE_CLEAR = 4.05;
const COLLINEAR_GAP = 1.05;
// Arrowhead width is 8px (graph.js); keep incoming tips strictly farther apart than one marker.
export const PORT_CLEAR = 9;
// Unified SAT overlap tolerance (px) shared by route search, repair screening, and verification.
const ARROW_SAT_EPS = .1;
const sides = ['top', 'right', 'bottom', 'left'];
const vertical = side => side === 'top' || side === 'bottom';
const distance = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const expand = ({ x, y, w, h }, d) => ({ x: x - d, y: y - d, w: w + d * 2, h: h + d * 2 });
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// Segment against the open interior: even a segment parallel to an outline needs clearance.
// The router calls this for every candidate leg and obstacle, so the two slabs are spelled out.
function hits(a, b, rect) {
  let lo = 0, hi = 1;
  const dx = b.x - a.x;
  if (Math.abs(dx) < 1e-8) { if (a.x <= rect.x || a.x >= rect.x + rect.w) return false; }
  else {
    const p = (rect.x - a.x) / dx, q = (rect.x + rect.w - a.x) / dx;
    lo = Math.max(lo, Math.min(p, q)); hi = Math.min(hi, Math.max(p, q));
    if (lo >= hi) return false;
  }
  const dy = b.y - a.y;
  if (Math.abs(dy) < 1e-8) { if (a.y <= rect.y || a.y >= rect.y + rect.h) return false; }
  else {
    const p = (rect.y - a.y) / dy, q = (rect.y + rect.h - a.y) / dy;
    lo = Math.max(lo, Math.min(p, q)); hi = Math.min(hi, Math.max(p, q));
    if (lo >= hi) return false;
  }
  return lo < hi;
}

function attachment(node, side, type, offset = 0, coord) {
  const v = vertical(side), sign = side === 'top' || side === 'left' ? -1 : 1;
  const shape = !node.frame && (type === 'flowchart' ? flowOutlineName(node.shape)
    : node.kind === 'choice' ? 'diam' : node.kind === 'start' || node.kind === 'end' ? 'circle'
      : node.kind === 'state' ? 'rounded' : node.kind === 'note' ? 'note' : null);
  const plain = v ? { x: node.w / 2, y: sign < 0 ? 0 : node.h } : { x: sign < 0 ? 0 : node.w, y: node.h / 2 };
  if (v) plain.x = coord === undefined ? plain.x + node.w * offset : coord - node.x;
  else plain.y = coord === undefined ? plain.y + node.h * offset : coord - node.y;
  const local = shape ? outlinePort(shapeOutline(shape, node.w, node.h, node.direction), side, v ? plain.x : plain.y) : plain;
  const port = { x: node.x + local.x, y: node.y + local.y };
  const stub = v ? { x: port.x, y: node.y + (sign < 0 ? -10 : node.h + 10) }
    : { x: node.x + (sign < 0 ? -10 : node.w + 10), y: port.y };
  return { port, stub };
}

function straight(a, b) {
  return { p0: a, c1: a, c2: b, p1: b };
}

function sharesRun(a, b, p, q, gap = 1, span = 4) {
  const same = (a, b) => Math.abs(a - b) < .01;
  const axis = same(a.x, b.x) && same(p.x, q.x) && Math.abs(a.x - p.x) < gap - .001 ? 'y'
    : same(a.y, b.y) && same(p.y, q.y) && Math.abs(a.y - p.y) < gap - .001 ? 'x' : null;
  return axis && Math.min(Math.max(a[axis], b[axis]), Math.max(p[axis], q[axis])) - Math.max(Math.min(a[axis], b[axis]), Math.min(p[axis], q[axis])) > span;
}

export function crosses(a, b) {
  const side = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return side(a.p0, a.p1, b.p0) * side(a.p0, a.p1, b.p1) < -1e-6 &&
    side(b.p0, b.p1, a.p0) * side(b.p0, b.p1, a.p1) < -1e-6;
}

function pointSegDistSq(pt, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq > 1e-12 ? Math.min(1, Math.max(0, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq)) : 0;
  const px = a.x + dx * t - pt.x, py = a.y + dy * t - pt.y;
  return px * px + py * py;
}

function pointOnSegments(pt, segments, tol = 1.5) {
  const maxSq = tol * tol;
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (pointSegDistSq(pt, s.p0, s.p1) <= maxSq) return true;
  }
  return false;
}

// A side port should lead away from the node, not wrap back around its near corner.
function cornerHook(points, box, axis) {
  if (points.length < 4) return false;
  const [port, lead, turn, next] = points;
  const d = lead[axis] - port[axis];
  const opposite = d * (next[axis] - turn[axis]) < 0;
  return opposite && (d * (next[axis] - port[axis]) < 0 || hits(turn, next, expand(box, TRACK_GAP)));
}

// Score the original rounded route and sharp replacements on the same axes.
// A quarter-turn contributes distance on both axes, but is not a separate run.
// Jump arcs step off the run by HOP_R; count only their along-run span, not the arch height.
function routeQuality(segments, lateral) {
  let length = 0, travel = 0, bends = 0, previous;
  for (const { p0, p1, kind } of segments) {
    if (kind === 'jump') {
      const dx = Math.abs(p1.x - p0.x), dy = Math.abs(p1.y - p0.y);
      length += Math.max(dx, dy);
      if (previous === lateral) travel += lateral === 'x' ? dx : dy;
      continue;
    }
    const d = distance(p0, p1);
    if (d < .01) continue;
    length += d;
    travel += Math.abs(p1[lateral] - p0[lateral]);
    const axis = Math.abs(p0.x - p1.x) < .01 ? 'y' : Math.abs(p0.y - p1.y) < .01 ? 'x' : null;
    if (!axis) continue;
    if (previous && previous !== axis) bends++;
    previous = axis;
  }
  const excess = Math.max(0, travel - Math.abs(segments.at(-1).p1[lateral] - segments[0].p0[lateral]));
  return { bends, excess, cost: length + bends * 16 + excess };
}

function hasEdgeMarker(edge, side) {
  if (!edge) return false;
  const mark = edge[`${side}Mark`] ?? (edge[`${side}Arrow`] || (side === 'end' && edge.arrow) ? 'point' : 'none');
  return mark !== 'none';
}

function arrowTriangle(tip, nbr) {
  const len = Math.hypot(nbr.x - tip.x, nbr.y - tip.y);
  if (len < .001) return null;
  const u = (nbr.x - tip.x) / len, v = (nbr.y - tip.y) / len;
  return {
    tip,
    pts: [
      tip,
      { x: tip.x + 8 * u - 4 * v, y: tip.y + 8 * v + 4 * u },
      { x: tip.x + 8 * u + 4 * v, y: tip.y + 8 * v - 4 * u },
    ],
  };
}

export function triOverlap(a, b, eps = ARROW_SAT_EPS) {
  if (Math.abs(a.tip.x - b.tip.x) >= 19 || Math.abs(a.tip.y - b.tip.y) >= 19) return false;
  if (Math.hypot(a.tip.x - b.tip.x, a.tip.y - b.tip.y) >= 19) return false;
  for (const pts of [a.pts, b.pts]) {
    for (let i = 0; i < 3; i++) {
      const p = pts[i], q = pts[(i + 1) % 3];
      const dx = q.x - p.x, dy = q.y - p.y;
      const len = Math.hypot(dx, dy);
      if (!len) continue;
      const nx = -dy, ny = dx;
      let aMin = Infinity, aMax = -Infinity, bMin = Infinity, bMax = -Infinity;
      for (let k = 0; k < 3; k++) {
        const pa = nx * a.pts[k].x + ny * a.pts[k].y;
        const pb = nx * b.pts[k].x + ny * b.pts[k].y;
        if (pa < aMin) aMin = pa;
        if (pa > aMax) aMax = pa;
        if (pb < bMin) bMin = pb;
        if (pb > bMax) bMax = pb;
      }
      if (Math.min(aMax, bMax) - Math.max(aMin, bMin) <= eps * len) return false;
    }
  }
  return true;
}

export function edgeMarkerTris(edge, segments) {
  if (!edge || !segments?.length) return [];
  const tris = [];
  for (const isEnd of [false, true]) {
    if (!hasEdgeMarker(edge, isEnd ? 'end' : 'start')) continue;
    const seg = isEnd ? segments[segments.length - 1] : segments[0];
    const tip = isEnd ? seg.p1 : seg.p0;
    const pts = isEnd ? [seg.c2, seg.c1, seg.p0] : [seg.c1, seg.c2, seg.p1];
    const nbr = pts.find(p => Math.hypot(p.x - tip.x, p.y - tip.y) > .001);
    const tri = nbr && arrowTriangle(tip, nbr);
    if (tri) tris.push(tri);
  }
  return tris;
}

function markerBoxesOf(edge, segments) {
  if (!edge || !segments?.length) return [];
  const boxes = [];
  for (const isEnd of [false, true]) {
    if (!hasEdgeMarker(edge, isEnd ? 'end' : 'start')) continue;
    const seg = isEnd ? segments[segments.length - 1] : segments[0];
    const tip = isEnd ? seg.p1 : seg.p0;
    const pts = isEnd ? [seg.c2, seg.c1, seg.p0] : [seg.c1, seg.c2, seg.p1];
    const nbr = pts.find(p => Math.hypot(p.x - tip.x, p.y - tip.y) > .001);
    if (!nbr) continue;
    const len = Math.hypot(nbr.x - tip.x, nbr.y - tip.y);
    const u = (nbr.x - tip.x) / len, v = (nbr.y - tip.y) / len;
    const ex = tip.x + 8 * u, ey = tip.y + 8 * v;
    const padX = 4 * Math.abs(v) + 1.5, padY = 4 * Math.abs(u) + 1.5;
    const x0 = Math.min(tip.x, ex) - padX, x1 = Math.max(tip.x, ex) + padX;
    const y0 = Math.min(tip.y, ey) - padY, y1 = Math.max(tip.y, ey) + padY;
    boxes.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }
  return boxes;
}

function lowerBound(arr, target) {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid].c < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const EMPTY_INDEX = { h: [], v: [], diag: [], maxDiagW: 0, stubs: [], length: 0 };

// Spatial segment index partitioned into horizontal (sorted by y), vertical (sorted by x),
// diagonal/non-axis-aligned chords (sorted by x0 with maxDiagW bound), and tiny (<0.01) stubs.
// Preserves exact equivalence with brute-force sharesRun/crosses/hits across all orientations.
export function indexSegs(list) {
  if (!list || !list.length) return EMPTY_INDEX;
  const h = [], v = [], diag = [], stubs = [];
  let maxDiagW = 0;
  for (let i = 0; i < list.length; i++) {
    const seg = list[i];
    const { p0, p1 } = seg;
    const x0 = Math.min(p0.x, p1.x), x1 = Math.max(p0.x, p1.x);
    const y0 = Math.min(p0.y, p1.y), y1 = Math.max(p0.y, p1.y);
    const sameX = Math.abs(p0.x - p1.x) < .01;
    const sameY = Math.abs(p0.y - p1.y) < .01;
    if (sameX && sameY) stubs.push({ p0, p1, x0, x1, y0, y1 });
    else if (sameY) h.push({ p0, p1, c: p0.y, x0, x1, y0, y1 });
    else if (sameX) v.push({ p0, p1, c: p0.x, x0, x1, y0, y1 });
    else {
      const w = x1 - x0;
      if (w > maxDiagW) maxDiagW = w;
      diag.push({ p0, p1, c: x0, x0, x1, y0, y1 });
    }
  }
  if (h.length > 1) h.sort((a, b) => a.c - b.c);
  if (v.length > 1) v.sort((a, b) => a.c - b.c);
  if (diag.length > 1) diag.sort((a, b) => a.c - b.c);
  return { h, v, diag, maxDiagW, stubs, length: list.length };
}

export function segShares(p0, p1, indexed, gap, span) {
  if (!indexed || !indexed.length) return false;
  const sameX = Math.abs(p0.x - p1.x) < .01;
  const sameY = Math.abs(p0.y - p1.y) < .01;
  if (!sameX && !sameY) return false;
  const x0 = Math.min(p0.x, p1.x), x1 = Math.max(p0.x, p1.x);
  const y0 = Math.min(p0.y, p1.y), y1 = Math.max(p0.y, p1.y);
  if (sameX && indexed.v.length) {
    const arr = indexed.v, hi = p0.x + gap;
    for (let i = lowerBound(arr, p0.x - gap); i < arr.length && arr[i].c <= hi; i++) {
      const s = arr[i];
      if (s.y1 - y0 <= span || y1 - s.y0 <= span) continue;
      if (sharesRun(p0, p1, s.p0, s.p1, gap, span)) return true;
    }
  }
  if (sameY && indexed.h.length) {
    const arr = indexed.h, hi = p0.y + gap;
    for (let i = lowerBound(arr, p0.y - gap); i < arr.length && arr[i].c <= hi; i++) {
      const s = arr[i];
      if (s.x1 - x0 <= span || x1 - s.x0 <= span) continue;
      if (sharesRun(p0, p1, s.p0, s.p1, gap, span)) return true;
    }
  }
  const stubs = indexed.stubs;
  for (let i = 0; i < stubs.length; i++) {
    const s = stubs[i];
    if (s.x1 < x0 - gap || s.x0 > x1 + gap || s.y1 < y0 - gap || s.y0 > y1 + gap) continue;
    if (sharesRun(p0, p1, s.p0, s.p1, gap, span)) return true;
  }
  return false;
}

export function segCrossesCount(p0, p1, indexed, stopOnFirst = false) {
  if (!indexed || !indexed.length) return 0;
  const x0 = Math.min(p0.x, p1.x), x1 = Math.max(p0.x, p1.x);
  const y0 = Math.min(p0.y, p1.y), y1 = Math.max(p0.y, p1.y);
  const seg = { p0, p1 };
  let count = 0;
  if (indexed.v.length) {
    const arr = indexed.v, hi = x1 + .02;
    for (let i = lowerBound(arr, x0 - .02); i < arr.length && arr[i].c <= hi; i++) {
      const s = arr[i];
      if (s.x1 <= x0 || s.x0 >= x1 || s.y1 <= y0 || s.y0 >= y1) continue;
      if (crosses(seg, s)) {
        count++;
        if (stopOnFirst) return count;
      }
    }
  }
  if (indexed.h.length) {
    const arr = indexed.h, hi = y1 + .02;
    for (let i = lowerBound(arr, y0 - .02); i < arr.length && arr[i].c <= hi; i++) {
      const s = arr[i];
      if (s.x1 <= x0 || s.x0 >= x1 || s.y1 <= y0 || s.y0 >= y1) continue;
      if (crosses(seg, s)) {
        count++;
        if (stopOnFirst) return count;
      }
    }
  }
  if (indexed.diag.length) {
    const arr = indexed.diag;
    for (let i = lowerBound(arr, x0 - indexed.maxDiagW - 1e-6); i < arr.length && arr[i].c < x1; i++) {
      const s = arr[i];
      if (s.x1 <= x0 || s.y1 <= y0 || s.y0 >= y1) continue;
      if (crosses(seg, s)) {
        count++;
        if (stopOnFirst) return count;
      }
    }
  }
  const stubs = indexed.stubs;
  for (let i = 0; i < stubs.length; i++) {
    const s = stubs[i];
    if (s.x1 <= x0 || s.x0 >= x1 || s.y1 <= y0 || s.y0 >= y1) continue;
    if (crosses(seg, s)) {
      count++;
      if (stopOnFirst) return count;
    }
  }
  return count;
}

function segBoxHits(indexed, box) {
  if (!indexed || !indexed.length) return false;
  const x0 = box.x, x1 = box.x + box.w, y0 = box.y, y1 = box.y + box.h;
  if (indexed.h.length) {
    const arr = indexed.h, hi = y1 + .02;
    for (let i = lowerBound(arr, y0 - .02); i < arr.length && arr[i].c <= hi; i++) {
      const s = arr[i];
      if (s.x1 < x0 || s.x0 > x1 || s.y1 < y0 || s.y0 > y1) continue;
      if (hits(s.p0, s.p1, box)) return true;
    }
  }
  if (indexed.v.length) {
    const arr = indexed.v, hi = x1 + .02;
    for (let i = lowerBound(arr, x0 - .02); i < arr.length && arr[i].c <= hi; i++) {
      const s = arr[i];
      if (s.x1 < x0 || s.x0 > x1 || s.y1 < y0 || s.y0 > y1) continue;
      if (hits(s.p0, s.p1, box)) return true;
    }
  }
  if (indexed.diag.length) {
    const arr = indexed.diag;
    for (let i = lowerBound(arr, x0 - indexed.maxDiagW - 1e-6); i < arr.length && arr[i].c <= x1; i++) {
      const s = arr[i];
      if (s.x1 < x0 || s.y1 < y0 || s.y0 > y1) continue;
      if (hits(s.p0, s.p1, box)) return true;
    }
  }
  const stubs = indexed.stubs;
  for (let i = 0; i < stubs.length; i++) {
    const s = stubs[i];
    if (s.x1 < x0 || s.x0 > x1 || s.y1 < y0 || s.y0 > y1) continue;
    if (hits(s.p0, s.p1, box)) return true;
  }
  return false;
}

function indexBoxes(obstacles) {
  if (!obstacles.length) return { byX: [], byY: [], maxW: 0, maxH: 0 };
  let maxW = 0, maxH = 0;
  const byX = new Array(obstacles.length), byY = new Array(obstacles.length);
  for (let i = 0; i < obstacles.length; i++) {
    const r = obstacles[i];
    if (r.w > maxW) maxW = r.w;
    if (r.h > maxH) maxH = r.h;
    byX[i] = { c: r.x, r };
    byY[i] = { c: r.y, r };
  }
  byX.sort((a, b) => a.c - b.c);
  byY.sort((a, b) => a.c - b.c);
  return { byX, byY, maxW, maxH };
}

function clearOfBoxes(a, b, obsIdx, obstacles) {
  if (!obstacles.length) return true;
  if (Math.abs(a.x - b.x) < 1e-8) {
    const x = a.x, y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
    const arr = obsIdx.byX;
    for (let i = lowerBound(arr, x - obsIdx.maxW - 1e-6); i < arr.length && arr[i].c < x; i++) {
      const r = arr[i].r;
      if (r.x + r.w > x && r.y < y1 && r.y + r.h > y0 && hits(a, b, r)) return false;
    }
    return true;
  }
  if (Math.abs(a.y - b.y) < 1e-8) {
    const y = a.y, x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x);
    const arr = obsIdx.byY;
    for (let i = lowerBound(arr, y - obsIdx.maxH - 1e-6); i < arr.length && arr[i].c < y; i++) {
      const r = arr[i].r;
      if (r.y + r.h > y && r.x < x1 && r.x + r.w > x0 && hits(a, b, r)) return false;
    }
    return true;
  }
  return !obstacles.some(r => hits(a, b, r));
}

// clearOf: parallel runs a forward route must keep EDGE_CLEAR away from (edges that read as one
// line otherwise). Without it the old 1px tolerance applies, so a route is never lost.
// lanes: x / y of the straight runs the edge had before repair. A detour tries them first.
function shortest(from, to, obstacles, occupied, type, bounds, label, original, back, frameSides, arrivals, clearOf = [], lanes = { x: [], y: [] }, board = false, forward = null, portGuard = null, prebuilt = null) {
  let best = null, score = Infinity, needsDetour = true;
  const occIdx = prebuilt?.occIdx ?? indexSegs(occupied);
  const clearIdx = prebuilt?.clearIdx ?? indexSegs(clearOf);
  const frameIdx = prebuilt?.frameIdx ?? indexSegs(frameSides);
  const sibIdx = forward?.siblings ? (prebuilt?.sibIdx ?? indexSegs(forward.siblings)) : null;
  // Track coordinates beside obstacles, frames and (for back edges) other runs; only the midpoint
  // differs between searches, so the fixed part is collected once per route.
  const fixedKey = back || board || forward ? 'withTracks' : 'noTracks';
  let fixed = prebuilt?.fixedCache?.[fixedKey];
  if (!fixed) {
    fixed = {};
    for (const [key, span] of [['x', 'w'], ['y', 'h']]) {
      const frameTracks = frameSides.filter(({ p0, p1 }) => p0[key] === p1[key])
        .flatMap(({ p0 }) => {
          const at = p0[key], clearance = board && label ? Math.max(TRACK_CLEAR, label[span] / 2 + 2) : TRACK_CLEAR;
          return clearance === TRACK_CLEAR ? [at - TRACK_CLEAR, at + TRACK_CLEAR]
            : [at - TRACK_CLEAR, at + TRACK_CLEAR, at - clearance, at + clearance];
        });
      const tracks = (back || board || forward) ? occupied.filter(({ p0, p1 }) => Math.abs(p0[key] - p1[key]) < .01)
        .flatMap(({ p0 }) => [p0[key] - TRACK_GAP, p0[key] + TRACK_GAP]) : [];
      const outerTracks = !board && label ? [label[span] / 2 + 1, bounds[span] - label[span] / 2 - 1] : [];
      fixed[key] = [...new Set([6, bounds[span] - 6, ...outerTracks, ...tracks, ...frameTracks, ...obstacles.flatMap(r => [r[key] - 1, r[key] + r[span] + 1])])]
        .filter(x => x >= 4 && x <= bounds[span] - 4)
        .sort((a, b) => a - b);
    }
    if (prebuilt?.fixedCache) prebuilt.fixedCache[fixedKey] = fixed;
  }
  const obsIdx = prebuilt?.obsIdx ?? indexBoxes(obstacles);
  const sorted = prebuilt?.sortedCache?.[fixedKey] ?? new Map();
  if (prebuilt?.sortedCache && !prebuilt.sortedCache[fixedKey]) prebuilt.sortedCache[fixedKey] = sorted;
  const candidates = (a, b, key, span) => {
    const midpoint = (a[key] + b[key]) / 2;
    const cacheKey = key + midpoint;
    let out = sorted.get(cacheKey);
    if (!out) {
      const arr = fixed[key];
      let lo = 0, hi = arr.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (arr[mid] < midpoint) lo = mid + 1;
        else hi = mid;
      }
      let l = lo - 1, r = lo;
      out = [];
      if (midpoint >= 4 && midpoint <= bounds[span] - 4 && (r >= arr.length || arr[r] !== midpoint)) {
        out.push(midpoint);
      }
      while (out.length < 28 && (l >= 0 || r < arr.length)) {
        const dl = l >= 0 ? midpoint - arr[l] : Infinity;
        const dr = r < arr.length ? arr[r] - midpoint : Infinity;
        if (dl <= dr) out.push(arr[l--]);
        else out.push(arr[r++]);
      }
      sorted.set(cacheKey, out);
    }
    return out;
  };
  const clear = (a, b) => clearOfBoxes(a, b, obsIdx, obstacles);
  const fromBox = expand(from, 4), toBox = expand(to, 4);
  const inside = board && (board.insideFrom ? from : board.insideTo ? to : null);
  const fitsInside = p => !inside || p.x >= inside.x && p.x <= inside.x + inside.w && p.y >= inside.y && p.y <= inside.y + inside.h;
  const orderedPort = (port, side, peer, ports) => {
    const axis = vertical(side) ? 'x' : 'y', span = axis === 'x' ? 'w' : 'h';
    const at = peer[axis] + peer[span] / 2;
    return ports.every(old => {
      if (side !== old.side) return true;
      const delta = at - (old.peer[axis] + old.peer[span] / 2);
      return Math.abs(port[axis] - old.port[axis]) >= EDGE_CLEAR - .001 && delta * (port[axis] - old.port[axis]) >= 0;
    });
  };
  const attach = (box, side, offset, coord) => {
    if (!board) return attachment(box, side, type, offset, coord);
    const v = vertical(side), first = side === 'top' || side === 'left';
    const along = coord ?? (v ? box.x + box.w * (.5 + offset) : box.y + box.h * (.5 + offset));
    const face = v ? box.y + (first ? 0 : box.h) : box.x + (first ? 0 : box.w);
    const lead = face + (first ? -1 : 1) * (inside ? 4 : TRACK_CLEAR) * (box === inside ? -1 : 1);
    return v ? { port: { x: along, y: face }, stub: { x: along, y: lead } }
      : { port: { x: face, y: along }, stub: { x: lead, y: along } };
  };
  const fromGlyphText = !board && !from.frame && type === 'flowchart' && Boolean(from.lines?.length && shapeGlyphBox(flowOutlineName(from.shape), from.w, from.h, from.direction));
  const toGlyphText = !board && !to.frame && type === 'flowchart' && Boolean(to.lines?.length && shapeGlyphBox(flowOutlineName(to.shape), to.w, to.h, to.direction));
  const search = (source, target, startOffset, endOffset, detour, sharedCoord) => {
    const start = attach(from, source, startOffset, sharedCoord), end = attach(to, target, endOffset, sharedCoord);
    const { port: fromPort } = start, { port: toPort } = end;
    // A straight connection does not need room for two full turning stubs.
    const mid = sharedCoord === undefined ? null : { x: (fromPort.x + toPort.x) / 2, y: (fromPort.y + toPort.y) / 2 };
    const a = mid ?? start.stub, b = mid ?? end.stub;
    const pointsToward = ({ port, stub }) => (mid.x - port.x) * (stub.x - port.x) + (mid.y - port.y) * (stub.y - port.y) > 0;
    if (mid && (!pointsToward(start) || !pointsToward(end))) return;
    if (board && (!orderedPort(fromPort, source, to, board.fromPorts) || !orderedPort(toPort, target, from, board.toPorts))) return;
    if (!clear(fromPort, a) || !clear(b, toPort)) return;
    if (arrivals.some(edge => distance(edge.end, toPort) < TRACK_CLEAR)) return;
    if (portGuard?.toPorts?.some(p => Math.hypot(p.x - toPort.x, p.y - toPort.y) < portGuard.toClear)) return;
    if (portGuard?.toArrowStems?.some(p => Math.hypot(p.x - toPort.x, p.y - toPort.y) < portGuard.toClear)) return;
    if (portGuard?.toStems?.some(p => Math.hypot(p.x - toPort.x, p.y - toPort.y) < EDGE_CLEAR)) return;
    if (portGuard?.fromPorts?.some(p => Math.hypot(p.x - fromPort.x, p.y - fromPort.y) < portGuard.fromClear)) return;
    if (portGuard?.fromArrivals?.some(p => Math.hypot(p.x - fromPort.x, p.y - fromPort.y) < portGuard.fromClear)) return;
    if (portGuard?.toMarkerTris?.length && portGuard.hasEnd) {
      const tri = arrowTriangle(toPort, b);
      if (tri && portGuard.toMarkerTris.some(other => triOverlap(tri, other, ARROW_SAT_EPS))) return;
    }
    if (portGuard?.fromMarkerTris?.length && portGuard.hasStart) {
      const tri = arrowTriangle(fromPort, a);
      if (tri && portGuard.fromMarkerTris.some(other => triOverlap(tri, other, ARROW_SAT_EPS))) return;
    }
    if (distance(fromPort, a) + distance(a, b) + distance(b, toPort) >= score) return;
    const validate = mids => {
      const points = [fromPort, a, ...mids, b, toPort].filter((p, i, all) => !i || distance(p, all[i - 1]) > (board ? 0 : .001));
      if (inside && !points.every(fitsInside)) return;
      let length = 0;
      for (let i = 1; i < points.length; i++) {
        const prev = points[i - 2], a = points[i - 1], b = points[i];
        if (prev && (prev.x === a.x && a.x === b.x || prev.y === a.y && a.y === b.y) &&
            distance(prev, a) + distance(a, b) > distance(prev, b) + .001) return;
        length += distance(a, b);
      }
      const compact = points.filter((p, i) => !i || i === points.length - 1 ||
        Math.abs(distance(points[i - 1], p) + distance(p, points[i + 1]) - distance(points[i - 1], points[i + 1])) > .001 ||
        (points[i - 1].x !== points[i + 1].x && points[i - 1].y !== points[i + 1].y));
      const bends = compact.length - 2;
      if (forward?.maxBends != null && bends > forward.maxBends) return;
      if (forward?.refine && (cornerHook(compact, from, forward.lateral) ||
          cornerHook(compact.slice(-4).reverse(), to, forward.lateral))) return;
      const cost = length + bends * 16;
      // Cheap cost first: a leg that cannot beat the best route needs no obstacle tests.
      if (cost >= score) return;
      for (let i = 2; i < points.length - 1; i++) {
        if (from !== inside && hits(points[i - 1], points[i], fromBox) || to !== inside && hits(points[i - 1], points[i], toBox)) return;
        if (!clear(points[i - 1], points[i])) return;
      }
      const segments = compact.slice(1).map((p, i) => straight(compact[i], p));
      // Reject self-intersecting detours (e.g. a 6-segment loop crossing its own earlier leg).
      for (let i = 0; i < segments.length; i++) {
        for (let j = i + 2; j < segments.length; j++) {
          if (crosses(segments[i], segments[j])) return;
        }
      }
      const occGap = board ? (board.provisional ? 4 : EDGE_CLEAR) : back ? TRACK_GAP : (forward?.maxBends != null || forward?.strictClear || portGuard?.strictOcc ? EDGE_CLEAR : COLLINEAR_GAP);
      const occSpan = board ? 0 : back ? 8 : 4;
      const clearGap = forward && (forward.maxBends == null || from.parent !== to.parent) ? TRACK_GAP : EDGE_CLEAR;
      for (const { p0, p1 } of segments) {
        if (segShares(p0, p1, occIdx, occGap, occSpan) ||
            (back && segShares(p0, p1, occIdx, COLLINEAR_GAP, 4)) ||
            (clearIdx.length && segShares(p0, p1, clearIdx, clearGap, 4)) ||
            (sibIdx && segCrossesCount(p0, p1, sibIdx, true) > 0) ||
            (frameIdx.length && segShares(p0, p1, frameIdx, TRACK_CLEAR, 12)) ||
            (arrivals.length && arrivals.some(edge => edge.segments.some(seg => crosses({ p0, p1 }, seg) ||
              sharesRun(p0, p1, seg.p0, seg.p1, TRACK_CLEAR, 8))))) return;
      }
      let crossingPenalty = 0;
      if (forward) {
        const forbidCross = forward.maxBends != null;
        for (const { p0, p1 } of segments) {
          crossingPenalty += segCrossesCount(p0, p1, occIdx, forbidCross);
          if (forbidCross && crossingPenalty) return;
        }
      } else if (back && !board) {
        for (const { p0, p1 } of segments) crossingPenalty += segCrossesCount(p0, p1, occIdx, false);
      }
      // Going upstream to find a gutter makes a hook at the endpoint. Prefer a gutter
      // that can be reached without doubling back, even when the route is longer.
      const retreat = forward ? segments.reduce((sum, seg) =>
        sum + Math.max(0, forward.coordinate(seg.p0) - forward.coordinate(seg.p1)), 0) : 0;
      const maxRetreat = forward?.maxRetreat ?? (forward?.maxBends != null ? .001 : Infinity);
      if (retreat > maxRetreat) return;
      const excess = forward?.refine ? routeQuality(segments, forward.lateral).excess : 0;
      // Fixed-glyph nodes (e.g. bolt, fork) place external labels to their right by default;
      // prefer faces or vertical offsets clear of the external label band.
      const glyphTextHit = (fromGlyphText && source === 'right' && Math.abs(fromPort.y - (from.y + from.h / 2)) <= from.lines.length * 9.5 + 2)
        || (toGlyphText && target === 'right' && Math.abs(toPort.y - (to.y + to.h / 2)) <= to.lines.length * 9.5 + 2);
      const flowCost = cost + crossingPenalty * (forward ? 240 : 120) + retreat * 6 + excess + (glyphTextHit ? 400 : 0);
      if (flowCost >= score) return;
      let labelRect = label;
      if (label) {
        const box = p => ({ ...label, x: p.x - label.w / 2, y: p.y - label.h / 2 });
        const occPad = board || forward?.maxBends != null ? 2 : .5;
        const occHits = box => segBoxHits(occIdx, expand(box, occPad));
        const ownMarkers = portGuard?.edgeMeta ? markerBoxesOf(portGuard.edgeMeta, segments) : [];
        const extraMarkers = portGuard?.otherMarkers || [];
        const allowEdgeHit = portGuard?.allowLabelEdgeHit === true;
        const allowed = box => box.x >= 0 && box.y >= 0 && box.x + box.w <= bounds.w && box.y + box.h <= bounds.h &&
          ![from, to, ...obstacles, ...ownMarkers, ...extraMarkers].some(r => r !== inside && overlaps(box, r)) &&
          (allowEdgeHit || !occHits(box)) && (!board ||
          fitsInside(box) && fitsInside({ x: box.x + box.w, y: box.y + box.h }) &&
          !frameSides.some(seg => hits(seg.p0, seg.p1, box)));
        const legs = compact.slice(1).map((p, i) => [compact[i], p]).sort(([p, q], [r, s]) => distance(r, s) - distance(p, q));
        labelRect = null;
        for (const [p, q] of legs) {
          for (const f of [.5, .35, .65, .2, .8]) {
            const candidate = box({ x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f });
            if (allowed(candidate)) { labelRect = candidate; break; }
          }
          if (labelRect) break;
        }
        if (!labelRect) {
          for (const [p, q] of legs) {
            if (distance(p, q) < 24) continue;
            for (const f of [.12, .28, .42, .58, .72, .88]) {
              const candidate = box({ x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f });
              if (allowed(candidate)) { labelRect = candidate; break; }
            }
            if (labelRect) break;
          }
        }
        if (!labelRect && original && forward?.maxBends == null) {
          const oldCenter = { x: label.x + label.w / 2, y: label.y + label.h / 2 };
          if (pointOnSegments(oldCenter, segments, 1.5) && allowed(label)) labelRect = label;
        }
        if (!labelRect) return;
      }
      best = { start: fromPort, end: toPort, labelRect, segments, ...(board ? { source, target } : {}) };
      score = flowCost;
      needsDetour = crossingPenalty > 0 || retreat > .001 || glyphTextHit || (forward?.refine && !forward.noDetour && bends > 2);
    };
    if (a.x === b.x || a.y === b.y) validate([]);
    if (sharedCoord !== undefined) return;
    validate([{ x: a.x, y: b.y }]); validate([{ x: b.x, y: a.y }]);
    if (forward?.maxBends === 1) return;
    // Path length alone (before bends) already rules most tracks out; skip those without building
    // the path. The .01 margin keeps every track validate could still accept.
    const ends = distance(fromPort, a) + distance(b, toPort) - .01;
    const trackLimit = forward?.maxBends != null ? 14 : 28;
    const tracksNear = (key, span) => {
      const middle = candidates(a, b, key, span).slice(0, trackLimit);
      return forward?.refine && forward.maxBends == null && !forward.straightOnly
        ? new Set([...middle, ...candidates(a, a, key, span).slice(0, 6), ...candidates(b, b, key, span).slice(0, 6)]) : middle;
    };
    const xs = tracksNear('x', 'w'), ys = tracksNear('y', 'h');
    for (const x of xs) {
      if (ends + Math.abs(a.x - x) + Math.abs(a.y - b.y) + Math.abs(x - b.x) < score) validate([{ x, y: a.y }, { x, y: b.y }]);
    }
    for (const y of ys) {
      if (ends + Math.abs(a.y - y) + Math.abs(a.x - b.x) + Math.abs(y - b.y) < score) validate([{ x: a.x, y }, { x: b.x, y }]);
    }
    if (detour && !forward?.noDetour && (!best || (forward && needsDetour))) {
      const railCap = forward?.cappedDetour ? 8 : 12;
      const nearCap = forward?.cappedDetour ? 5 : 9;
      if (forward) {
        // Try the outer gutter independently of the midpoint track limit. The two turns
        // can lie in different rank gaps, e.g. below a source frame and above a target.
        const axis = vertical(forward.exit) ? 'x' : 'y', along = axis === 'x' ? 'y' : 'x';
        const rails = candidates(a, b, axis, axis === 'x' ? 'w' : 'h');
        const depth = axis === 'x' ? 'h' : 'w', span = axis === 'x' ? 'w' : 'h';
        const near = p => new Set([p[along], ...candidates(p, p, along, depth).slice(0, nearCap)]);
        const starts = near(a), endsAt = near(b);
        const walls = frameSides.filter(({ p0, p1 }) => p0[axis] === p1[axis]).map(({ p0 }) => p0[axis]);
        const low = Math.min(...walls) - TRACK_CLEAR, high = Math.max(...walls) + TRACK_CLEAR;
        const railTracks = [...new Set([...lanes[axis], ...rails.slice(0, railCap), low, high, low - TRACK_GAP,
          high + TRACK_GAP, 6, bounds[span] - 6])];
        for (const rail of railTracks) for (const at of starts) for (const bt of endsAt) {
          if (rail < 4 || rail > bounds[span] - 4 || ends + Math.abs(a[along] - at) + Math.abs(at - bt) +
              Math.abs(bt - b[along]) + Math.abs(a[axis] - rail) + Math.abs(b[axis] - rail) >= score) continue;
          validate([{ ...a, [along]: at }, { [axis]: rail, [along]: at },
            { [axis]: rail, [along]: bt }, { ...b, [along]: bt }]);
        }
      }
      // Travel down separate local corridors, then change tracks in the rank gap.
      const corridorCap = forward?.cappedDetour ? 4 : 7;
      const gapCap = forward?.cappedDetour ? 5 : 8;
      const near = (p, key, span) => candidates(p, p, key, span).slice(0, corridorCap);
      const aX = near(a, 'x', 'w'), bX = near(b, 'x', 'w');
      const aY = near(a, 'y', 'h'), bY = near(b, 'y', 'h');
      // The gap track nearest the midpoint can still lie inside a subgraph the edge must pass. The
      // edge's own earlier lanes (in a compact layout, the channel the outer layout kept beside that
      // subgraph) come first.
      const gapTracks = (list, key, span) => [...new Set([...lanes[key].filter(v => v >= 4 && v <= bounds[span] - 4), ...list.slice(0, gapCap), 6, bounds[span] - 6])];
      for (const y of gapTracks(candidates(a, b, 'y', 'h'), 'y', 'h')) for (const x1 of aX) for (const x2 of bX) {
        if (ends + Math.abs(a.x - x1) + Math.abs(a.y - y) + Math.abs(x1 - x2) + Math.abs(y - b.y) + Math.abs(x2 - b.x) >= score) continue;
        validate([{ x: x1, y: a.y }, { x: x1, y }, { x: x2, y }, { x: x2, y: b.y }]);
      }
      for (const x of gapTracks(candidates(a, b, 'x', 'w'), 'x', 'w')) for (const y1 of aY) for (const y2 of bY) {
        if (ends + Math.abs(a.y - y1) + Math.abs(a.x - x) + Math.abs(y1 - y2) + Math.abs(x - b.x) + Math.abs(y2 - b.y) >= score) continue;
        validate([{ x: a.x, y: y1 }, { x, y: y1 }, { x, y: y2 }, { x: b.x, y: y2 }]);
      }
    }
  };
  if (board) {
    // Try ports inside the common projection of facing sides before searching detours.
    // Clamp to the destination centre when possible, so fan-out follows destination order.
    for (const [key, span, low, high] of [['x', 'w', 'top', 'bottom'], ['y', 'h', 'left', 'right']]) {
      const inset = box => Math.min(8, box[span] / 4);
      const overlapLo = Math.max(from[key], to[key]), overlapHi = Math.min(from[key] + from[span], to[key] + to[span]);
      if (overlapHi <= overlapLo) continue;
      const lo = Math.min((overlapLo + overlapHi) / 2, Math.max(from[key] + inset(from), to[key] + inset(to)));
      const hi = Math.max((overlapLo + overlapHi) / 2, Math.min(from[key] + from[span] - inset(from), to[key] + to[span] - inset(to)));
      const clamp = value => Math.max(lo, Math.min(hi, value));
      const preferred = clamp(to[key] + to[span] / 2);
      const cross = key === 'x' ? 'y' : 'x', size = key === 'x' ? 'h' : 'w';
      const pair = from[cross] + from[size] <= to[cross] ? [high, low]
        : to[cross] + to[size] <= from[cross] ? [low, high] : null;
      const pairs = inside ? [[low, low], [high, high]] : pair ? [pair] : [];
      for (const faces of pairs) for (const coord of new Set([preferred, (lo + hi) / 2, clamp(preferred - TRACK_GAP), clamp(preferred + TRACK_GAP), lo, hi])) {
        search(...faces, 0, 0, false, coord);
        if (best && !inside) return best;
      }
    }
  }
  if (forward) {
    const { exit, enter } = forward;
    const axis = vertical(exit) ? 'x' : 'y', span = vertical(exit) ? 'w' : 'h';
    for (const box of [to, from]) {
      const coord = box[axis] + box[span] / 2;
      const inset = forward.straightMargin ?? 6;
      if ([from, to].every(b => coord >= b[axis] + inset && coord <= b[axis] + b[span] - inset)) {
        search(exit, enter, 0, 0, false, coord);
      }
    }
    if (forward.straightOnly) return best;
  }
  const sources = forward ? sides.filter(side => side !== forward.enter) : sides;
  const targets = forward ? sides.filter(side => side !== forward.exit) : sides;
  for (const source of sources) for (const target of targets) {
    search(source, target, 0, 0, false);
    if (fromGlyphText && source === 'right') for (const off of [-.2, .2, -.35, .35]) search(source, target, off, 0, false);
    if (toGlyphText && target === 'right') for (const off of [-.2, .2, -.35, .35]) search(source, target, 0, off, false);
    if (forward?.maxBends != null) {
      const shift = (box, side) => {
        const axis = vertical(side) ? 'x' : 'y', span = vertical(side) ? 'w' : 'h';
        return lanes[axis].filter(coord => coord >= box[axis] + 6 && coord <= box[axis] + box[span] - 6)
          .slice(0, 3).map(coord => (coord - box[axis]) / box[span] - .5);
      };
      for (const offset of shift(from, source)) search(source, target, offset, 0, false);
      for (const offset of shift(to, target)) {
        search(source, target, 0, offset, false);
        if (fromGlyphText && source === 'right') for (const u of [-.2, .2, -.35, .35]) search(source, target, u, offset, false);
      }
    }
  }
  if (forward?.maxBends != null) return best;
  // Parallel links may exhaust center ports. Try separated ports before longer paths.
  for (const offset of [-.2, .2, -.35, .35]) {
    if (best && !board && (!forward || !needsDetour)) break;
    for (const source of sources) for (const target of targets) for (const [u, v] of [[offset, 0], [0, offset], [offset, offset]]) {
      search(source, target, u, v, false);
    }
  }
  if (forward?.refine && needsDetour) {
    // An obstacle-defined corridor may begin inside the facing side of the node.
    // Try putting the port on that channel rather than adding two turns to reach it.
    const axis = forward.lateral, span = axis === 'x' ? 'w' : 'h';
    const offsets = box => {
      const tracks = fixed[axis].filter(at => at >= box[axis] + 6 && at <= box[axis] + box[span] - 6).sort((a, b) => a - b);
      const center = box[axis] + box[span] / 2;
      const extremes = [...tracks.slice(0, 3), ...tracks.slice(-3)];
      return [...new Set([...extremes, ...tracks.sort((a, b) => Math.abs(a - center) - Math.abs(b - center)).slice(0, 4)])]
        .map(at => (at - center) / box[span]);
    };
    for (const offset of offsets(from)) for (const end of [0, -.2, .2]) search(forward.exit, forward.enter, offset, end, false);
    for (const offset of offsets(to)) for (const start of [0, -.2, .2]) search(forward.exit, forward.enter, start, offset, false);
  }
  if (!forward?.noDetour) {
    for (const offset of forward?.cappedDetour ? [0] : [0, -.2, .2]) {
      if (best && (!forward || !needsDetour)) break;
      for (const source of sources) for (const target of targets) {
        search(source, target, offset, offset, true);
        if (offset === 0 && fromGlyphText && source === 'right') {
          for (const off of [-.2, .2, -.35, .35]) search(source, target, off, 0, true);
        }
        if (offset === 0 && toGlyphText && target === 'right') {
          for (const off of [-.2, .2, -.35, .35]) search(source, target, 0, off, true);
        }
      }
    }
  }
  return best;
}

const curvePoint = ({ p0, c1, c2, p1 }, t) => {
  const u = 1 - t, at = k => u ** 3 * p0[k] + 3 * u * u * t * c1[k] + 3 * u * t * t * c2[k] + t ** 3 * p1[k];
  return { x: at('x'), y: at('y') };
};

function pointOnEdgeCurves(pt, segments, tol = 2) {
  const maxSq = tol * tol;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (['x', 'y'].some(key => [seg.c1, seg.c2, seg.p1].every(p => Math.abs(p[key] - seg.p0[key]) < 1e-8))) {
      if (pointSegDistSq(pt, seg.p0, seg.p1) <= maxSq) return true;
    } else {
      let prev = seg.p0;
      for (let k = 1; k <= 12; k++) {
        const next = curvePoint(seg, k / 12);
        if (pointSegDistSq(pt, prev, next) <= maxSq) return true;
        prev = next;
      }
    }
  }
  return false;
}

// Loops hang off the right side of a vertical flow and the bottom of a horizontal one.
function loopArea({ segments }, owner, lateral) {
  const xs = segments.flatMap(({ p0, p1 }) => [p0.x, p1.x]), ys = segments.flatMap(({ p0, p1 }) => [p0.y, p1.y]);
  const x = lateral === 'x' ? owner.x + owner.w : Math.min(...xs), y = lateral === 'x' ? Math.min(...ys) : owner.y + owner.h;
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

function borders({ x, y, w, h }) {
  const a = { x, y }, b = { x: x + w, y }, c = { x: x + w, y: y + h }, d = { x, y: y + h };
  return [straight(a, b), straight(b, c), straight(c, d), straight(d, a)];
}

export function repairRoutes(geometry, redirects = new Map(), { board = false, provisional = false, moved, forkTargets, retry } = {}) {
  const nodes = new Map(geometry.nodes.map(node => [node.id, node]));
  const frames = new Map(geometry.frames.map(frame => [frame.id, { ...frame, frame: true }]));
  const endpoint = id => nodes.get(id) ?? frames.get(id);
  const ancestors = node => {
    const result = new Set([node.id]);
    for (let id = node.parent; board ? id != null : id; id = frames.get(id)?.parent) result.add(id);
    return result;
  };
  const checkBorders = !board;
  const pending = new Set(redirects.keys());
  // Self-loops are fixed by layout and skipped below. Reserve both ends before
  // screening ordinary edges, independent of their declaration or repair order.
  const fixedLoops = board ? [] : geometry.edges.filter(e => e.self && e.style !== 'invisible');
  const settled = fixedLoops.flatMap(e => e.segments);
  const settledMarkers = fixedLoops.flatMap(e => edgeMarkerTris(e, e.segments));
  const selfLoopLabels = fixedLoops.filter(e => e.labelRect).map(e => expand(e.labelRect, 1));
  const ports = new Map();
  const reserve = (box, peer, port, side) => {
    if (!ports.has(box.id)) ports.set(box.id, []);
    ports.get(box.id).push({ peer, port, side });
  };
  const direction = geometry.direction;
  const faces = { TB: ['bottom', 'top'], BT: ['top', 'bottom'], LR: ['right', 'left'], RL: ['left', 'right'] }[direction];
  const lateral = faces && (vertical(faces[0]) ? 'x' : 'y');
  // An ordinary edge that enters the node between the legs reads as another end of the loop.
  const loopAreas = lateral && geometry.type !== 'er' ? fixedLoops.filter(e => endpoint(e.from)).map(e => loopArea(e, endpoint(e.from), lateral)) : [];
  // The loop rectangle starts at the reserved box, but on an inset or sloping
  // outline the actual legs start inside it. Protect those strokes individually:
  // filling the entire bounding box would block the other faces of the glyph.
  if (retry?.loops) for (const e of fixedLoops) {
    const owner = endpoint(e.from);
    if (!owner) continue;
    for (const { x, y } of [e.start, e.end]) {
      const w = owner.x + owner.w - x, h = owner.y + owner.h - y;
      if (lateral === 'x' && w > 0) loopAreas.push({ x, y: y - .5, w, h: 1 });
      if (lateral === 'y' && h > 0) loopAreas.push({ x: x - .5, y, w: 1, h });
    }
  }
  const straighten = !board && geometry.model?.variant !== 'agentflow' && (geometry.type === 'flowchart' || geometry.type === 'state');
  const isFlowchart = !board && geometry.type === 'flowchart' && !geometry.model?.nodes.some(node => node.block);
  // Explicit frame routes already own their ports and tracks; retain their repair order.
  const projectForward = straighten && !geometry.model?.edges.some(edge => edge.fromFrame || edge.toFrame);
  // Custom blocks (e.g. class cards) paint their own geometry on top of graph layout.
  const polishFlow = projectForward && isFlowchart;
  const checkTracks = !board;
  const rawNodes = [...nodes.values()];
  const rawTitles = [...frames.values()].map(f => f.titleRect).filter(r => r?.w && r.h);
  const edgeHasClearLabel = (edge, occIdx, markerBoxes, otherLabels) => {
    const r = edge.labelRect;
    if (!r || !edge.segments?.length) return true;
    const fitsCanvas = b => b.x >= 0 && b.y >= 0 && b.x + b.w <= geometry.width && b.y + b.h <= geometry.height;
    const clearBox = b => fitsCanvas(b)
      && !rawNodes.some(n => overlaps(b, n))
      && !rawTitles.some(t => overlaps(b, t))
      && !markerBoxes.some(m => overlaps(b, m))
      && !otherLabels.some(l => overlaps(b, l))
      && !segBoxHits(occIdx, retry?.labels ? expand(b, 2) : b);
    const rCenter = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    if (pointOnEdgeCurves(rCenter, edge.segments, 2) && clearBox(r)) return true;
    for (const seg of edge.segments) {
      if (!['x', 'y'].some(key => [seg.c1, seg.c2, seg.p1].every(p => Math.abs(p[key] - seg.p0[key]) < 1e-8))) continue;
      const dx = seg.p1.x - seg.p0.x, dy = seg.p1.y - seg.p0.y;
      const len = Math.hypot(dx, dy);
      if (len < 1) continue;
      const steps = Math.min(64, Math.max(2, Math.ceil(len / 6)));
      for (let i = 0; i < steps; i += 1) {
        const at = (i + .5) / steps;
        const px = seg.p0.x + dx * at, py = seg.p0.y + dy * at;
        if (clearBox({ ...r, x: px - r.w / 2, y: py - r.h / 2 })) return true;
      }
    }
    return false;
  };
  const coordinate = p => direction === 'LR' ? p.x : direction === 'RL' ? -p.x : direction === 'BT' ? -p.y : p.y;
  const back = e => e.reversed || (e.start && e.end && coordinate(e.start) > coordinate(e.end) + 1);
  // Reserve the forward tracks first; a back edge is the one that yields.
  const span = edge => {
    const { from, to } = redirects.get(edge.id);
    return Math.abs(coordinate(endpoint(from) ?? edge.start) - coordinate(endpoint(to) ?? edge.end));
  };
  // Vary only the tie-breaker. Reserved tracks and projections still take precedence.
  const ordered = [...geometry.edges];
  if (retry?.reverse) ordered.reverse();
  if (retry?.longest) ordered.sort((a, b) => distance(b.start, b.end) - distance(a.start, a.end));
  ordered.sort((a, b) => Number(!!back(a)) - Number(!!back(b)) || (projectForward ?
    Number(pending.has(a.id)) - Number(pending.has(b.id)) ||
    (pending.has(a.id) && pending.has(b.id) ? span(a) - span(b) : 0) : 0));
  const frameSides = [...frames.values()].flatMap(borders);
  const frameIdxShared = indexSegs(frameSides);
  const nodeBorders = new Map([...nodes.values()].map(node => [node.id, borders(node)]));
  let anyRepaired = false;
  for (const edge of ordered) {
    if (edge.style === 'invisible' || edge.self || !edge.segments?.length) continue;
    const redirect = redirects.get(edge.id);
    const from = endpoint(redirect?.from ?? edge.from), to = endpoint(redirect?.to ?? edge.to);
    if (!from || !to || from === to) continue;
    const fromAncestors = ancestors(from), toAncestors = ancestors(to);
    const exempt = new Set([...fromAncestors, ...toAncestors]);
    const boxes = [...nodes.values(), ...frames.values()].filter(box => !exempt.has(box.id));
    const isBack = !!back(edge);
    const obstacles = boxes.map(box => expand(box, box.frame ? 5 : TRACK_CLEAR));
    const titles = [...frames.values()].flatMap(f => f.titleRect && f.titleRect.w && f.titleRect.h ? [expand(f.titleRect, 5)] : []);
    const tight = [...boxes.map(r => expand(r, 1.5)), ...titles, ...selfLoopLabels];
    const occupiedOf = () => geometry.edges.filter(other => other !== edge && other.style !== 'invisible' && !pending.has(other.id)).flatMap(other => other.segments);
    const occupied = isBack ? occupiedOf() : null;
    const arrivals = to.kind === 'end' ? geometry.edges.filter(other => other !== edge && other.to === to.id && other.end &&
      (distance(other.start, other.end) > distance(edge.start, edge.end) ||
        distance(other.start, other.end) === distance(edge.start, edge.end) && other.id < edge.id)) : [];
    const hugs = (seg, box) => nodeBorders.get(box.id)?.some(side => sharesRun(seg.p0, seg.p1, side.p0, side.p1, TRACK_CLEAR, 8));
    let collision = !!redirect || edge.segments.some(seg => boxes.some(box => !box.frame && hugs(seg, box)) ||
      occupied?.some(other => sharesRun(seg.p0, seg.p1, other.p0, other.p1, TRACK_GAP, 8)) ||
      frameSides.some(side => sharesRun(seg.p0, seg.p1, side.p0, side.p1, TRACK_CLEAR, 12)) ||
      arrivals.some(other => other.segments.some(run => crosses(seg, run) ||
        sharesRun(seg.p0, seg.p1, run.p0, run.p1, TRACK_CLEAR, 8))));
    if (!collision) for (const seg of edge.segments) {
      let prev = seg.p0;
      for (let i = 1; i <= 5; i++) {
        const next = curvePoint(seg, i / 5);
        if (tight.some(r => hits(prev, next, r))) { collision = true; break; }
        prev = next;
      }
      if (collision) break;
    }
    // Track separation runs consistently across graph sizes (no 30/31 cliff):
    // collinear runs (<= 1px) always trigger repair; near-parallel runs (<= 4px)
    // trigger bounded, retreat-free repair so we never trade a slight parallel
    // graze for a spaghetti detour.
    const hardCollision = collision;
    let nearParallel = false, collinear = false, borderHit = false, arrowClash = false, labelBlocked = false, loopHit = false;
    if (!collision && checkTracks) {
      const borderAvoid = checkBorders ? [...borders(from), ...borders(to)] : [];
      borderHit = Boolean(borderAvoid.length && edge.segments.some(seg => borderAvoid.some(other => sharesRun(seg.p0, seg.p1, other.p0, other.p1, COLLINEAR_GAP, 4))));
      collinear = edge.segments.some(seg => settled.some(other => sharesRun(seg.p0, seg.p1, other.p0, other.p1, COLLINEAR_GAP, 4)));
      // A frame exit can run alongside a member's track. Only separate external links:
      // a frame-to-descendant connection must keep its inward-facing port.
      nearParallel = !borderHit && !collinear && (isFlowchart || retry?.tracks) && !isBack &&
        !fromAncestors.has(to.id) && !toAncestors.has(from.id) &&
        edge.segments.some(seg => settled.some(other => sharesRun(seg.p0, seg.p1, other.p0, other.p1, EDGE_CLEAR, 8)));
      collision = borderHit || collinear || nearParallel;
    }
    const overlap = collinear || nearParallel;
    if (checkTracks && !hardCollision) {
      const ownTris = edgeMarkerTris(edge, edge.segments);
      if (ownTris.length && ownTris.some(t => settledMarkers.some(o => triOverlap(t, o, ARROW_SAT_EPS)))) {
        arrowClash = true;
        collision = true;
      }
    }
    if (!collision && edge.segments.some(seg => loopAreas.some(area => hits(seg.p0, seg.p1, area)))) {
      loopHit = true;
      collision = true;
    }
    let preOccAll = null, preOccIdx = null;
    if (!collision && (isFlowchart || geometry.type === 'state' || retry?.labels) && edge.labelRect && !edge.fromFrame && !edge.toFrame) {
      preOccAll = occupied ?? occupiedOf();
      preOccIdx = indexSegs(preOccAll);
      const allMarkers = geometry.edges.flatMap(e => e.style === 'invisible' || pending.has(e.id) ? [] : markerBoxesOf(e, e.segments));
      const otherLabels = geometry.edges.filter(e => e !== edge && e.labelRect && !pending.has(e.id)).map(e => e.labelRect);
      if (!edgeHasClearLabel(edge, preOccIdx, allMarkers, otherLabels)) {
        labelBlocked = true;
        collision = true;
      }
    }
    const jog = straighten && !redirect && !isBack && lateral && edge.segments.length > 2 &&
      !moved?.has(edge.to) && !forkTargets?.has(edge.to) &&
      (moved?.has(edge.from) || Math.abs(edge.start[lateral] - edge.end[lateral]) < STRAIGHTEN_GAP) &&
      edge.segments.every(seg => coordinate(seg.p0) <= coordinate(seg.p1) + .001);
    // Try simple alternatives for lateral reversals even on long routes. Never
    // use the expensive detour search just to improve an already valid edge.
    const original = polishFlow && !redirect && !isBack && lateral && edge.segments.length >= 3
      ? routeQuality(edge.segments, lateral) : null;
    const hook = original && original.bends >= 3 && original.excess > .01;
    const polish = hook || (original && original.bends <= 3 &&
      edge.segments.filter(({ p0, p1 }) => Math.abs(p0.x - p1.x) < .01 || Math.abs(p0.y - p1.y) < .01).length >= 3 &&
      Math.abs(edge.end[lateral] - edge.start[lateral]) >= TRACK_CLEAR &&
      (Math.abs(edge.segments[0].p1[lateral] - edge.start[lateral]) > .01 ||
       Math.abs(edge.end[lateral] - edge.segments.at(-1).p0[lateral]) > .01));
    if (!collision && !jog && !polish) {
      if (checkTracks) {
        settled.push(...edge.segments);
        settledMarkers.push(...edgeMarkerTris(edge, edge.segments));
      }
      continue;
    }
    const labelObstacles = geometry.edges.filter(other => other !== edge && other.labelRect && (!(board || projectForward) || !pending.has(other.id)))
      .map(other => expand(other.labelRect, 2));
    // A forward route keeps clear of other forward routes. Back edges yield later, so their current
    // runs are not reserved yet.
    const forwardRuns = isBack || board ? [] : geometry.edges.filter(other => other !== edge && other.style !== 'invisible' &&
      !pending.has(other.id) && !back(other)).flatMap(other => other.segments);
    const lanes = { x: [], y: [] };
    for (const { p0, p1 } of edge.segments) {
      if (Math.abs(p0.x - p1.x) < .01) lanes.x.push(p0.x);
      if (Math.abs(p0.y - p1.y) < .01) lanes.y.push(p0.y);
    }
    const boardPorts = board && { insideFrom: toAncestors.has(from.id), insideTo: fromAncestors.has(to.id),
      fromPorts: ports.get(from.id) ?? [], toPorts: ports.get(to.id) ?? [], provisional };
    // Keep arrowheads and departure ports separated symmetrically (start/start, start/end, end/end)
    // using both tip spacing and exact SAT arrowhead-triangle intersection tests.
    const toPorts = !board && !to.frame ? geometry.edges
      .filter(other => other !== edge && other.to === to.id && other.end && other.style !== 'invisible' && !pending.has(other.id))
      .map(other => other.end) : null;
    const toOutEdges = straighten && !to.frame ? geometry.edges
      .filter(other => other !== edge && other.from === to.id && other.start && other.style !== 'invisible' && !pending.has(other.id)) : [];
    const toArrowStems = toOutEdges.filter(other => hasEdgeMarker(other, 'start')).map(other => other.start);
    const toStems = toOutEdges.filter(other => !hasEdgeMarker(other, 'start')).map(other => other.start);
    const fromPorts = !board && !from.frame ? geometry.edges
      .filter(other => other !== edge && other.from === from.id && other.start && other.style !== 'invisible' && !pending.has(other.id))
      .map(other => other.start) : null;
    const fromArrivals = straighten && !from.frame ? geometry.edges
      .filter(other => other !== edge && other.to === from.id && other.end && other.style !== 'invisible' && !pending.has(other.id))
      .map(other => other.end) : null;
    const edgeHasStart = hasEdgeMarker(edge, 'start');
    const edgeHasEnd = hasEdgeMarker(edge, 'end');
    const activeOtherEdges = !board ? geometry.edges
      .filter(other => other !== edge && other.style !== 'invisible' && !pending.has(other.id)) : [];
    const toMarkerTris = !board && edgeHasEnd ? activeOtherEdges
      .filter(other => other.to === to.id || other.from === to.id)
      .flatMap(other => edgeMarkerTris(other, other.segments)) : [];
    const fromMarkerTris = !board && edgeHasStart ? activeOtherEdges
      .filter(other => other.from === from.id || other.to === from.id)
      .flatMap(other => edgeMarkerTris(other, other.segments)) : [];
    const otherMarkers = !board && edge.labelRect ? activeOtherEdges
      .flatMap(other => markerBoxesOf(other, other.segments)) : [];
    const portGuard = (toPorts?.length || toArrowStems.length || toStems.length || fromPorts?.length || fromArrivals?.length || toMarkerTris.length || fromMarkerTris.length || edge.labelRect) ? {
      toPorts, toArrowStems, toStems, fromPorts, fromArrivals, toMarkerTris, fromMarkerTris, otherMarkers,
      hasStart: edgeHasStart, hasEnd: edgeHasEnd, edgeMeta: edge,
      toClear: edgeHasEnd ? Math.min(PORT_CLEAR, Math.max(4.5, Math.min(to.w, to.h) * .45)) : EDGE_CLEAR,
      fromClear: edgeHasStart ? Math.min(PORT_CLEAR, Math.max(4.5, Math.min(from.w, from.h) * .45)) : EDGE_CLEAR,
    } : null;
    const relaxedLabelGuard = portGuard && edge.labelRect ? { ...portGuard, allowLabelEdgeHit: true } : portGuard;
    const strictGuard = portGuard ? { ...portGuard, strictOcc: true } : { strictOcc: true };
    const markerOnlyGuard = (toMarkerTris.length || fromMarkerTris.length) ? {
      toMarkerTris, fromMarkerTris, hasStart: edgeHasStart, hasEnd: edgeHasEnd,
      edgeMeta: edge, allowLabelEdgeHit: true,
    } : null;
    const siblings = geometry.edges.filter(other => other !== edge && other.from === from.id && other.style !== 'invisible' &&
      !pending.has(other.id)).flatMap(other => other.segments);
    const forwardEligible = nearParallel || (projectForward && (redirect || collinear || arrowClash || labelBlocked || loopHit))
      || (isFlowchart && (collinear || arrowClash || labelBlocked || loopHit) && !edge.fromFrame && !edge.toFrame)
      || jog || polish;
    const baseForward = forwardEligible && !isBack && faces && {
      exit: faces[0], enter: faces[1], straightOnly: !!jog && !polish && !overlap && !arrowClash && !labelBlocked && !loopHit, coordinate, lateral,
      refine: polishFlow, siblings,
      straightMargin: moved?.has(edge.from) && Math.abs(edge.start[lateral] - edge.end[lateral]) >= STRAIGHTEN_GAP
        ? Math.min(14, (lateral === 'x' ? to.w : to.h) * .2) : 6,
    };
    const occAll = preOccAll ?? occupied ?? occupiedOf();
    const solid = [...obstacles, ...titles, ...labelObstacles];
    const occIdxShared = preOccIdx ?? indexSegs(occAll);
    const fwdIdxShared = forwardRuns.length ? indexSegs(forwardRuns) : EMPTY_INDEX;
    const sibIdxShared = siblings.length ? indexSegs(siblings) : EMPTY_INDEX;
    const reroute = areas => {
      const obsAll = areas.length ? [...solid, ...areas.map(area => expand(area, EDGE_CLEAR))] : solid;
      const obsIdxShared = indexBoxes(obsAll);
      const fixedCache = {};
      const sortedCache = {};
      // Crossing a loop is still better than giving up arrow or label clearance.
      const route = (clearOf, rule, guard = portGuard) => areas.length && guard !== portGuard && guard !== strictGuard ? null
        : shortest(from, to, obsAll, occAll, geometry.type,
          { w: geometry.width, h: geometry.height }, edge.labelRect, !redirect, isBack, frameSides, arrivals, clearOf, lanes, boardPorts, rule, guard, {
            obsIdx: obsIdxShared,
            occIdx: occIdxShared,
            clearIdx: clearOf === forwardRuns ? fwdIdxShared : EMPTY_INDEX,
            frameIdx: frameIdxShared,
            sibIdx: sibIdxShared,
            fixedCache,
            sortedCache,
          });
      if (overlap && baseForward) {
        // Staged bounded separation: first try 0-retreat 0-crossing, then allow crossings with
        // tight retreat cap and no exhaustive detour; relax 12px track gap to 4.05px EDGE_CLEAR
        // before falling back to a capped detour (and unconstrained repair) for true collinearity.
        const capBends = Math.min(4, Math.max(2, original?.bends ?? 2));
        return route(forwardRuns, { ...baseForward, maxBends: capBends, strictClear: true, noDetour: true })
          || route(forwardRuns, { ...baseForward, maxBends: undefined, maxRetreat: TRACK_GAP, strictClear: true, noDetour: true })
          || route([], { ...baseForward, maxBends: undefined, maxRetreat: TRACK_GAP, strictClear: true, noDetour: true })
          || route([], { ...baseForward, maxBends: undefined, maxRetreat: TRACK_GAP, strictClear: true, cappedDetour: true })
          || (collinear && route([], { ...baseForward, maxBends: undefined, maxRetreat: TRACK_GAP, cappedDetour: true }))
          || (collinear && route([], { ...baseForward, maxBends: undefined, cappedDetour: true }))
          // Only the scored retry can spend extra turns to separate near-parallel tracks.
          || (retry?.tracks && nearParallel && route([], { ...baseForward, strictClear: true }))
          || ((collinear || borderHit || arrowClash || retry?.tracks) && ((forwardRuns.length && route(forwardRuns, undefined, strictGuard)) || route([], undefined, strictGuard) || (borderHit && route([], undefined, markerOnlyGuard)) || (borderHit && route([], undefined, null))));
      }
      if (labelBlocked || arrowClash || loopHit) {
        return (baseForward && (
          route(forwardRuns, { ...baseForward, maxBends: undefined, maxRetreat: TRACK_GAP, strictClear: true, noDetour: true })
          || route([], { ...baseForward, maxBends: undefined, maxRetreat: TRACK_GAP, strictClear: true, noDetour: true })
          || route([], { ...baseForward, maxBends: undefined, maxRetreat: TRACK_GAP, strictClear: true, cappedDetour: true })
        )) || (forwardRuns.length && route(forwardRuns, undefined, strictGuard)) || route([], undefined, strictGuard);
      }
      const forward = baseForward && { ...baseForward, maxBends: hook ? 2 : polish ? 1 : (jog && !redirect) ? 0 : undefined };
      return (forward && (route(forwardRuns, forward) || (redirect && route([], forward)) || (redirect && route([], forward, relaxedLabelGuard)) || (redirect && markerOnlyGuard && route([], forward, markerOnlyGuard)) || (redirect && route([], forward, null)))) ||
        (collision && (!overlap || collinear) && (
          (forwardRuns.length && route(forwardRuns, undefined, strictGuard))
          || route([], undefined, strictGuard)
          || (forwardRuns.length && route(forwardRuns))
          || route([])
          || (hardCollision && edge.labelRect && ((forwardRuns.length && route(forwardRuns, undefined, relaxedLabelGuard)) || route([], undefined, relaxedLabelGuard)))
          || (hardCollision && markerOnlyGuard && route([], undefined, markerOnlyGuard))
          || (hardCollision && route([], undefined, null))
        ));
    };
    // Go around every loop when possible. Only a defect worse than a crossing justifies one.
    const replacement = (loopAreas.length && reroute(loopAreas))
      || (!loopAreas.length || (collision && !loopHit) ? reroute([]) : null);
    if (replacement && (collision || !original || routeQuality(replacement.segments, lateral).cost < original.cost - .01)) {
      pending.delete(edge.id);
      if (board) {
        reserve(from, to, replacement.start, replacement.source);
        reserve(to, from, replacement.end, replacement.target);
      }
      Object.assign(edge, replacement, { from: from.id, to: to.id, fromFrame: from.frame === true, toFrame: to.frame === true });
      if (replacement.labelRect && geometry.labels) {
        const label = geometry.labels.find(l => l.edge === edge.id);
        if (label) Object.assign(label, replacement.labelRect);
      }
      anyRepaired = true;
    }
    if (checkTracks) {
      settled.push(...edge.segments);
      settledMarkers.push(...edgeMarkerTris(edge, edge.segments));
    }
  }
  if (!board && anyRepaired) refreshJumps(geometry);
  return geometry;
}

const isStraightAxis = seg => seg.kind !== 'corner' && seg.kind !== 'jump' &&
  (Math.abs(seg.p0.x - seg.p1.x) < .01 || Math.abs(seg.p0.y - seg.p1.y) < .01) &&
  distance(seg.p0, seg.p1) > .01;

// A jump may span more than one crossing. Restore its underlying straight run
// before either counting crossings or placing new jumps.
function stripJumps(edges) {
  for (const edge of edges) {
    if (edge.style === 'invisible' || !edge.segments?.length) continue;
    if (!edge.segments.some(s => s.kind === 'jump')) continue;
    const clean = [];
    for (let i = 0; i < edge.segments.length; i += 1) {
      const seg = edge.segments[i];
      if (seg.kind === 'jump' && edge.segments[i + 1]?.kind === 'jump') {
        const next = edge.segments[i + 1];
        const prev = clean[clean.length - 1];
        const sameHoriz = Math.abs(seg.p0.y - next.p1.y) < .01 && prev && Math.abs(prev.p0.y - prev.p1.y) < .01 && Math.abs(prev.p1.y - seg.p0.y) < .01;
        const sameVert = Math.abs(seg.p0.x - next.p1.x) < .01 && prev && Math.abs(prev.p0.x - prev.p1.x) < .01 && Math.abs(prev.p1.x - seg.p0.x) < .01;
        if (prev && isStraightAxis(prev) && (sameHoriz || sameVert)) {
          clean[clean.length - 1] = straight(prev.p0, next.p1);
        } else {
          clean.push(straight(seg.p0, next.p1));
        }
        i += 1;
        continue;
      }
      const prev = clean[clean.length - 1];
      if (prev && isStraightAxis(prev) && isStraightAxis(seg) &&
          ((Math.abs(prev.p0.y - prev.p1.y) < .01 && Math.abs(seg.p0.y - seg.p1.y) < .01 && Math.abs(prev.p1.y - seg.p0.y) < .01) ||
           (Math.abs(prev.p0.x - prev.p1.x) < .01 && Math.abs(seg.p0.x - seg.p1.x) < .01 && Math.abs(prev.p1.x - seg.p0.x) < .01))) {
        clean[clean.length - 1] = straight(prev.p0, seg.p1);
      } else {
        clean.push(seg);
      }
    }
    edge.segments = clean;
  }
}

// Recompute jump arcs after route repair so rerouted crossings never leave orphaned bumps.
function refreshJumps(geometry) {
  const HOP_R = 5, KAPPA = 0.5522847498;
  const dir = geometry.direction || 'TB';
  const horizJumps = dir === 'TB' || dir === 'BT';
  const archSign = dir === 'BT' || dir === 'RL' ? 1 : -1;
  stripJumps(geometry.edges);
  // Collect all straight runs and endpoints across final settled routes.
  const runs = [], allEnds = [];
  for (const edge of geometry.edges) {
    if (edge.style === 'invisible' || !edge.segments?.length) continue;
    for (const seg of edge.segments) {
      if (!isStraightAxis(seg)) continue;
      const horizontal = Math.abs(seg.p0.y - seg.p1.y) < .01;
      runs.push({ edge, seg, horizontal });
      allEnds.push(seg.p0, seg.p1);
    }
  }
  // Re-insert jump arcs on runs matching the diagram's cross-axis where another edge crosses.
  const axisKey = horizJumps ? 'x' : 'y';
  const crossKey = horizJumps ? 'y' : 'x';
  for (const edge of geometry.edges) {
    if (edge.style === 'invisible' || !edge.segments?.length) continue;
    const out = [];
    let touched = false;
    for (const seg of edge.segments) {
      if (!isStraightAxis(seg) || (Math.abs(seg.p0.y - seg.p1.y) < .01) !== horizJumps) {
        out.push(seg);
        continue;
      }
      const a = seg.p0, b = seg.p1;
      const lo = Math.min(a[axisKey], b[axisKey]), hi = Math.max(a[axisKey], b[axisKey]);
      const coord = a[crossKey];
      const len = hi - lo;
      const stepDir = Math.sign(b[axisKey] - a[axisKey]) || 1;
      const hops = [];
      for (const other of runs) {
        if (other.edge === edge || other.horizontal === horizJumps) continue;
        const at = other.seg.p0[axisKey];
        if (at < lo + HOP_R + 14 || at > hi - HOP_R - 14) continue;
        const cLo = Math.min(other.seg.p0[crossKey], other.seg.p1[crossKey]);
        const cHi = Math.max(other.seg.p0[crossKey], other.seg.p1[crossKey]);
        if (coord < cLo + HOP_R + 10 || coord > cHi - HOP_R - 10) continue;
        const pt = horizJumps ? { x: at, y: coord } : { x: coord, y: at };
        if (allEnds.some(ep => Math.hypot(ep.x - pt.x, ep.y - pt.y) < 20)) continue;
        const along = (at - a[axisKey]) * stepDir;
        if (along > HOP_R + 6 && along < len - HOP_R - 6) hops.push({ pt, along });
      }
      if (!hops.length) { out.push(seg); continue; }
      hops.sort((p, q) => p.along - q.along);
      let cursor = a;
      for (const { pt } of hops) {
        if ((cursor[axisKey] - a[axisKey]) * stepDir > (pt[axisKey] - a[axisKey]) * stepDir - HOP_R - 1) continue;
        const before = { ...pt, [axisKey]: pt[axisKey] - stepDir * HOP_R };
        const after = { ...pt, [axisKey]: pt[axisKey] + stepDir * HOP_R };
        const top = { ...pt, [crossKey]: pt[crossKey] + archSign * HOP_R };
        out.push(straight(cursor, before));
        out.push({
          p0: before, p1: top, kind: 'jump',
          c1: { ...before, [crossKey]: before[crossKey] + archSign * HOP_R * KAPPA },
          c2: { ...top, [axisKey]: top[axisKey] - stepDir * HOP_R * KAPPA },
        });
        out.push({
          p0: top, p1: after, kind: 'jump',
          c1: { ...top, [axisKey]: top[axisKey] + stepDir * HOP_R * KAPPA },
          c2: { ...after, [crossKey]: after[crossKey] + archSign * HOP_R * KAPPA },
        });
        cursor = after;
        touched = true;
      }
      if (distance(cursor, b) > .01) out.push(straight(cursor, b));
    }
    if (touched) edge.segments = out;
  }
}

// Inspect the finished geometry, not the order-dependent intermediate reservations.
// Only used for small graphs. A short shared fan at a common port is not a track.
export function routeConflicts({ edges, nodes, frames }) {
  const paths = edges.filter(e => e.style !== 'invisible').map(e => ({ ...e }));
  stripJumps(paths);
  const markers = paths.flatMap(e => edgeMarkerTris(e, e.segments));
  const boxes = paths.flatMap(e => markerBoxesOf(e, e.segments));
  let arrows = 0, labels = 0, tracks = 0, loops = 0, crossings = 0, foreign = 0, through = 0;
  const fans = new Set();
  if (frames.length) {
    const parents = new Map(frames.map(f => [f.id, f.parent]));
    for (const n of nodes) {
      const own = new Set();
      for (let id = n.parent; id && !own.has(id); id = parents.get(id)) own.add(id);
      for (const f of frames) if (n.id !== f.id && !own.has(f.id) && overlaps(expand(n, -.5), f)) foreign++;
    }
  }
  for (let i = 0; i < markers.length; i++) {
    for (let j = 0; j < i; j++) if (triOverlap(markers[i], markers[j])) arrows++;
  }
  for (let i = 0; i < paths.length; i++) {
    const a = paths[i];
    if (nodes.some(n => n.id !== a.from && n.id !== a.to && a.segments.some(s => hits(s.p0, s.p1, n)))) through++;
    if (a.labelRect) {
      const box = a.labelRect;
      if (nodes.some(n => overlaps(box, n)) || boxes.some(b => overlaps(box, b)) ||
          paths.some(b => b !== a && ((b.labelRect && overlaps(box, b.labelRect)) ||
            b.segments.some(s => hits(s.p0, s.p1, box))))) labels++;
    }
    for (let j = 0; j < i; j++) {
      const b = paths[j];
      let close = false;
      for (const s of a.segments) for (const t of b.segments) {
        if (crosses(s, t)) {
          crossings++;
          if (a.self !== b.self) loops++;
        }
        if (close || !(sharesRun(s.p0, s.p1, t.p0, t.p1, EDGE_CLEAR, 8) ||
            sharesRun(s.p0, s.p1, t.p0, t.p1, COLLINEAR_GAP, 4))) continue;
        if (Math.min(distance(s.p0, s.p1), distance(t.p0, t.p1)) <= 26) {
          if (a.from === b.from && s === a.segments[0] && t === b.segments[0] && distance(s.p0, t.p0) <= EDGE_CLEAR) continue;
          if (a.to === b.to && s === a.segments.at(-1) && t === b.segments.at(-1) && distance(s.p1, t.p1) <= EDGE_CLEAR) continue;
        }
        close = true;
      }
      if (close) {
        tracks++;
        if (a.from === b.from) fans.add(a.from);
      }
    }
  }
  return { arrows, labels, tracks, loops, fans, through, foreign, crossings };
}

export function placeGraphLabels(geometry, measure) {
  const { nodes, frames, edges, width, height } = geometry;
  const titles = frames.map(f => f.titleRect).filter(r => r?.w && r.h);
  const paths = edges.map(edge => edge.style === 'invisible' ? [] : edge.segments.flatMap(seg => {
    if (['x', 'y'].some(key => [seg.c1, seg.c2, seg.p1].every(p => Math.abs(p[key] - seg.p0[key]) < 1e-8))) return [{ ...seg, straight: true }];
    return Array.from({ length: 12 }, (_, i) => ({ ...straight(curvePoint(seg, i / 12), curvePoint(seg, (i + 1) / 12)), straight: false }));
  }));
  const allMarkers = edges.flatMap(edge => edge.style === 'invisible' ? [] : markerBoxesOf(edge, edge.segments));
  const pathHits = (path, box) => path.some(seg => hits(seg.p0, seg.p1, box));
  const fits = box => box.x >= 0 && box.y >= 0 && box.x + box.w <= width && box.y + box.h <= height;
  edges.forEach((edge, index) => {
    const r = edge.labelRect;
    if (!r || !paths[index].length) return;
    const center = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    const blockers = [...nodes, ...titles, ...allMarkers, ...edges.flatMap(e => e !== edge && e.labelRect ? [e.labelRect] : [])];
    const blocked = box => !fits(box) || blockers.some(b => overlaps(box, b)) || paths.some((path, j) => j !== index && pathHits(path, box));
    // Layout reserves the middle of the outer run for a self-loop label. The run may be
    // shorter than the text, but moving the plate onto a leg would hide the turn instead.
    if (edge.self && !blocked(r)) return;
    const straightSegs = paths[index].filter(seg => seg.straight);
    const searchSegs = (segs) => {
      let best = null, score = Infinity;
      for (const { p0, p1 } of segs) {
        const dx = p1.x - p0.x, dy = p1.y - p0.y;
        const len = Math.hypot(dx, dy);
        if (!len) continue;
        const t = Math.min(1, Math.max(0, ((center.x - p0.x) * dx + (center.y - p0.y) * dy) / (len * len)));
        const steps = Math.min(128, Math.ceil(len / 5));
        for (const at of [t, ...Array.from({ length: steps }, (_, i) => (i + .5) / steps)]) {
          const p = { x: p0.x + dx * at, y: p0.y + dy * at };
          const box = { ...r, x: p.x - r.w / 2, y: p.y - r.h / 2 };
          if (blocked(box)) continue;
          // Prefer keeping a label chip inside the straight run rather than hanging past a corner.
          const overhang = Math.abs(dy) < .01
            ? Math.max(0, Math.min(p0.x, p1.x) - box.x) + Math.max(0, box.x + box.w - Math.max(p0.x, p1.x))
            : Math.abs(dx) < .01
              ? Math.max(0, Math.min(p0.y, p1.y) - box.y) + Math.max(0, box.y + box.h - Math.max(p0.y, p1.y))
              : 0;
          const cost = Math.hypot(p.x - center.x, p.y - center.y) + overhang * 4;
          if (cost >= score) continue;
          best = box;
          score = cost;
        }
      }
      return best;
    };
    const hostSegs = straightSegs.length ? straightSegs : paths[index];
    // Never let an opaque label plate cut across non-host business edges:
    // prefer straight runs clear of all blockers and other edges, then curved host segments.
    const best = searchSegs(hostSegs) || (straightSegs.length ? searchSegs(paths[index]) : null);
    if (best) {
      edge.labelRect = best;
      const label = geometry.labels.find(label => label.edge === edge.id);
      if (label) Object.assign(label, best);
    } else if (!pointOnSegments(center, paths[index], 2)) {
      // Never leave a label detached from its host path when every strict candidate is blocked:
      // snap to the least-penalized attached position along the host path.
      let fallback = null, fallbackScore = Infinity;
      for (const { p0, p1 } of paths[index]) {
        const dx = p1.x - p0.x, dy = p1.y - p0.y;
        const len = Math.hypot(dx, dy);
        if (!len) continue;
        const t = Math.min(1, Math.max(0, ((center.x - p0.x) * dx + (center.y - p0.y) * dy) / (len * len)));
        const steps = Math.min(64, Math.max(1, Math.ceil(len / 8)));
        for (const at of [t, ...Array.from({ length: steps }, (_, i) => (i + .5) / steps)]) {
          const p = { x: p0.x + dx * at, y: p0.y + dy * at };
          const box = { ...r, x: p.x - r.w / 2, y: p.y - r.h / 2 };
          const penalty = (fits(box) ? 0 : 10000)
            + (nodes.some(b => overlaps(box, b)) ? 2000 : 0)
            + (titles.some(b => overlaps(box, b)) ? 2000 : 0)
            + (allMarkers.some(b => overlaps(box, b)) ? 1000 : 0)
            + (edges.some(e => e !== edge && e.labelRect && overlaps(box, e.labelRect)) ? 1000 : 0)
            + (paths.some((path, j) => j !== index && pathHits(path, box)) ? 500 : 0)
            + Math.hypot(p.x - center.x, p.y - center.y) * .01;
          if (penalty < fallbackScore) { fallback = box; fallbackScore = penalty; }
        }
      }
      if (fallback) {
        edge.labelRect = fallback;
        const label = geometry.labels.find(label => label.edge === edge.id);
        if (label) Object.assign(label, fallback);
      }
    }
  });
  if (geometry.type !== 'flowchart') return;
  for (const n of nodes) {
    const glyph = shapeGlyphBox(flowOutlineName(n.shape), n.w, n.h, n.direction);
    if (!glyph || !n.lines.length) continue;
    const w = Math.max(...n.lines.map(value => measure(value, { size: 14, weight: 600 })));
    const h = n.lines.length * 19;
    const cx = n.x + glyph.x + glyph.w / 2;
    const rightX = n.x + glyph.x + glyph.w + 8, leftX = n.x + glyph.x - 8 - w;
    const midY = n.y + (n.h - h) / 2;
    const candidates = [
      { pos: 'right', left: false, rect: { x: rightX, y: midY, w, h } },
      { pos: 'left', left: true, rect: { x: leftX, y: midY, w, h } },
      { pos: 'below', left: false, rect: { x: cx - w / 2, y: n.y + glyph.y + glyph.h + 6, w, h } },
      { pos: 'above', left: false, rect: { x: cx - w / 2, y: n.y + glyph.y - 6 - h, w, h } },
    ];
    // For tall fixed glyphs (e.g. bolt, LR/RL fork), allow upper/lower side placement when center is crossed.
    if (glyph.h >= h + 8) {
      const topY = n.y + glyph.y, botY = n.y + glyph.y + glyph.h - h;
      candidates.push(
        { pos: 'right', left: false, y: topY, rect: { x: rightX, y: topY, w, h } },
        { pos: 'right', left: false, y: botY, rect: { x: rightX, y: botY, w, h } },
        { pos: 'left', left: true, y: topY, rect: { x: leftX, y: topY, w, h } },
        { pos: 'left', left: true, y: botY, rect: { x: leftX, y: botY, w, h } },
      );
    }
    const blocked = box => !fits(box) || paths.some(path => pathHits(path, expand(box, 2))) ||
      nodes.some(other => other !== n && overlaps(box, other)) ||
      allMarkers.some(mb => overlaps(box, mb)) ||
      edges.some(e => e.labelRect && overlaps(box, e.labelRect));
    // On a short bar the central side slots can both be occupied by arrows. Keep the
    // same anchor, moving the caption only as far as needed to clear the stem.
    let chosen = candidates.find(c => !blocked(c.rect));
    if (!chosen) {
      for (const dy of [-6, 6, -12, 12, -18, 18, -24, 24]) {
        const slot = candidates.slice(0, 2).find(c => !blocked({ ...c.rect, y: midY + dy }));
        if (slot) { chosen = { ...slot, y: midY + dy }; break; }
      }
    }
    chosen ??= candidates[0];
    n.glyphLabelLeft = chosen.left;
    n.glyphLabelPos = chosen.pos;
    n.glyphLabelY = chosen.y ?? null;
  }
}

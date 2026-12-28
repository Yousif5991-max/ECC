/** Turns a job into kerf-compensated contours with leads, in cutting order. */

import { endDepth, openingInstances, openingMinWidth } from './shapes.mjs';
import { wrapS } from './profile.mjs';
import { MAX_TOTAL_CUTS } from './limits.mjs';

const DEG = 180 / Math.PI;
const WRAP_STEP = 1.2;
const TOLERANCE = 0.02;

/**
 * Offset to the left of travel, seen from outside with X to the right.
 * `period` is the signed distance around the tube for wrap cuts, 0 for loops.
 */
export function offsetLeft(points, distance, period = 0) {
  const n = points.length;
  const neighbour = (i, dir) => {
    if (!period) return points[(i + dir + n) % n];
    if (i + dir < 0) return { s: points[n - 2].s - period, x: points[n - 2].x };
    if (i + dir > n - 1) return { s: points[1].s + period, x: points[1].x };
    return points[i + dir];
  };
  return points.map((pt, i) => {
    const a = neighbour(i, -1);
    const b = neighbour(i, 1);
    const l1 = Math.hypot(pt.x - a.x, pt.s - a.s) || 1;
    const l2 = Math.hypot(b.x - pt.x, b.s - pt.s) || 1;
    const n1 = { x: -(pt.s - a.s) / l1, s: (pt.x - a.x) / l1 };
    const n2 = { x: -(b.s - pt.s) / l2, s: (b.x - pt.x) / l2 };
    const len = Math.hypot(n1.x + n2.x, n1.s + n2.s) || 1;
    const m = { x: (n1.x + n2.x) / len, s: (n1.s + n2.s) / len };
    const scale = distance / Math.max(0.3, m.x * n1.x + m.s * n1.s);
    return { s: pt.s + m.s * scale, x: pt.x + m.x * scale };
  });
}

/** Signed area of a closed (s, x) contour. Positive for anticlockwise loops. */
function signedArea(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    sum += p.s * q.x - q.s * p.x;
  }
  return sum / 2;
}

/** True when offsetLeft inverted or collapsed a closed contour. */
function isCollapsed(before, after) {
  if (after.length < 3) return true;
  const a0 = signedArea(before);
  const a1 = signedArea(after);
  if (Math.abs(a1) < 1e-3 || Math.sign(a1) !== Math.sign(a0)) return true;
  let minS = Infinity, maxS = -Infinity, minX = Infinity, maxX = -Infinity;
  for (const p of after) {
    if (!Number.isFinite(p.s) || !Number.isFinite(p.x)) return true;
    if (p.s < minS) minS = p.s;
    if (p.s > maxS) maxS = p.s;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
  }
  return maxS - minS < 1e-3 && maxX - minX < 1e-3;
}

/** Lead-in from the waste, once round, past the start by `overcut`, then optional `leadOut` into waste. */
function addLeads(contour, period, lead, overcut, leadOut = 0) {
  const [p0, p1] = contour;
  const len = Math.hypot(p1.x - p0.x, p1.s - p0.s) || 1;
  const pierce = {
    s: p0.s + ((p1.x - p0.x) / len) * lead,
    x: p0.x - ((p1.s - p0.s) / len) * lead,
  };
  const loop = period ? contour : [...contour, p0];
  const path = [pierce, ...loop];
  let left = overcut;
  for (let i = 1; i < loop.length && left > 1e-6; i++) {
    const a = loop[i - 1];
    const b = loop[i];
    const d = Math.hypot(b.x - a.x, b.s - a.s);
    const t = Math.min(1, left / d);
    path.push({ s: a.s + (b.s - a.s) * t + period, x: a.x + (b.x - a.x) * t });
    left -= d;
  }
  if (leadOut > 1e-6 && path.length >= 2) {
    const prev = path[path.length - 2];
    const end = path[path.length - 1];
    const elen = Math.hypot(end.x - prev.x, end.s - prev.s) || 1;
    // Perpendicular left of travel moves back into the waste side.
    path.push({
      s: end.s + ((end.x - prev.x) / elen) * leadOut,
      x: end.x - ((end.s - prev.s) / elen) * leadOut,
    });
  }
  return path;
}

/** Drop points that lie on a straight machine move, within TOLERANCE. */
function simplify(points) {
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    if (j - i < 2) continue;
    const a = points[i].key;
    const b = points[j].key;
    const span = points[j].cum - points[i].cum || 1;
    let worst = 0;
    let at = -1;
    for (let k = i + 1; k < j; k++) {
      const t = (points[k].cum - points[i].cum) / span;
      const p = points[k].key;
      const off = Math.hypot(
        p[0] - a[0] - (b[0] - a[0]) * t,
        p[1] - a[1] - (b[1] - a[1]) * t,
        p[2] - a[2] - (b[2] - a[2]) * t,
      );
      if (off > worst) {
        worst = off;
        at = k;
      }
    }
    if (worst > TOLERANCE) {
      keep[at] = 1;
      stack.push([i, at], [at, j]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Split long runs so that rotary and height follow the tube between points. */
function densify(profile, points) {
  const step = profile.kind === 'round' ? 4 : WRAP_STEP;
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const dist = Math.hypot(b.x - a.x, b.s - a.s);
    if (!Number.isFinite(dist)) throw new RangeError('invalid-path');
    const parts = Math.min(10000, Math.max(1, Math.ceil(dist / step)));
    for (let k = 1; k <= parts; k++) {
      out.push({ s: a.s + ((b.s - a.s) * k) / parts, x: a.x + ((b.x - a.x) * k) / parts });
    }
  }
  return out;
}

/** (s, x) path to machine positions: x in mm, a in degrees, r from the axis. */
export function toMachine(profile, path) {
  let cum = 0;
  const dense = densify(profile, path).map((pt, i, all) => {
    if (i > 0) cum += Math.hypot(pt.x - all[i - 1].x, pt.s - all[i - 1].s);
    const { phi, r } = profile.polar(pt.s);
    return { x: pt.x, a: phi * DEG, r, cum, key: [pt.x, phi * profile.maxRadius, r] };
  });
  const kept = simplify(dense);
  return kept.map((pt, i) => ({ x: pt.x, a: pt.a, r: pt.r, d: i ? pt.cum - kept[i - 1].cum : 0 }));
}

function endContour(profile, depth, side, length) {
  const steps = Math.min(4000, Math.max(120, Math.ceil(profile.perimeter / WRAP_STEP)));
  const dir = side === 'left' ? 1 : -1;
  return Array.from({ length: steps + 1 }, (_, i) => {
    const s = (dir * i * profile.perimeter) / steps;
    const d = depth.at(s);
    return { s, x: side === 'left' ? d : length - d };
  });
}

/** One entry per physical cut. `error` is set when it cannot be made. */
export function buildCuts(job, machine, process, profile) {
  const { length } = job.tube;
  const kerf = Number.isFinite(process.kerf) && process.kerf >= 0 ? process.kerf : 0;
  const half = kerf / 2;
  const ends = {};
  const cuts = [];

  for (const side of ['left', 'right']) {
    const end = job[side];
    let depth = { at: () => 0, max: 0, shift: 0 };
    let error = null;
    try {
      depth = endDepth(profile, end);
    } catch (err) {
      error = err.message;
    }
    ends[side] = {
      depth,
      at: side === 'left' ? s => depth.at(s) : s => length - depth.at(s),
    };
    if (end.type === 'none') continue;
    const cut = { source: side, kind: 'end', type: end.type, copy: 0, copies: 1, error };
    if (!error) {
      const period = side === 'left' ? profile.perimeter : -profile.perimeter;
      const contour = endContour(profile, depth, side, length);
      cut.contour = contour;
      const leadIn = Number.isFinite(machine.leadIn) && machine.leadIn >= 0 ? machine.leadIn : 0;
      const overcut = Number.isFinite(machine.overcut) && machine.overcut >= 0 ? machine.overcut : 0;
      const leadOut = Number.isFinite(machine.leadOut) && machine.leadOut >= 0 ? machine.leadOut : 0;
      cut.path = addLeads(offsetLeft(contour, half, period), period, leadIn, overcut, leadOut);
      cut.x = side === 'left' ? 0 : length;
    }
    cuts.push(cut);
  }

  for (const opening of job.openings) {
    const base = { source: opening.id, kind: 'opening', type: opening.type };
    if (cuts.length >= MAX_TOTAL_CUTS) {
      cuts.push({ ...base, copy: 0, copies: 1, error: 'too-many-cuts' });
      continue;
    }
    let instances;
    try {
      instances = openingInstances(profile, opening);
    } catch (err) {
      cuts.push({ ...base, copy: 0, copies: 1, error: err.message });
      continue;
    }
    const narrow = openingMinWidth(opening);
    instances.forEach(({ centre, points }, copy) => {
      const cut = { ...base, copy, copies: instances.length, centre, contour: points, x: centre.x, error: null };
      if (narrow <= kerf * 1.2) {
        cut.error = 'smaller-than-kerf';
      } else {
        const offset = offsetLeft(points, half);
        if (isCollapsed(points, offset)) {
          cut.error = 'kerf-collapse';
        } else {
          const leadIn = Number.isFinite(machine.leadIn) && machine.leadIn >= 0 ? machine.leadIn : 0;
          const overcut = Number.isFinite(machine.overcut) && machine.overcut >= 0 ? machine.overcut : 0;
          const leadOutRaw = Number.isFinite(machine.leadOut) && machine.leadOut >= 0 ? machine.leadOut : 0;
          const lead = Math.min(leadIn, narrow / 2 - half);
          const leadOut = Math.min(leadOutRaw, Math.max(0, narrow / 2 - half));
          cut.path = addLeads(offset, 0, lead, Math.min(overcut, narrow / 2), leadOut);
        }
      }
      cuts.push(cut);
    });
  }

  return { ends, cuts: orderCuts(cuts, machine, profile) };
}

/** Free end first, then openings working back, and the chuck-side end last. */
function orderCuts(cuts, machine, profile) {
  const chuckLeft = machine.chuck !== 'right';
  const free = chuckLeft ? 'right' : 'left';
  const rank = cut => {
    if (cut.kind === 'opening') return 1;
    return cut.source === free ? 0 : 2;
  };
  const sorted = [...cuts].sort((p, q) =>
    rank(p) - rank(q)
    || (chuckLeft ? (q.x ?? 0) - (p.x ?? 0) : (p.x ?? 0) - (q.x ?? 0))
    || (p.centre?.s ?? 0) - (q.centre?.s ?? 0));

  let lastA = 0;
  let index = 0;
  for (const cut of sorted) {
    if (cut.error) continue;
    const start = { ...cut.path[0] };
    const shift = wrapS(profile, start.s) - start.s;
    let positions = toMachine(profile, cut.path.map(p => ({ s: p.s + shift, x: p.x })));
    let turns = Math.round((lastA - positions[0].a) / 360) * 360;
    let shifted = positions.map(p => ({ ...p, a: p.a + turns }));
    const limit = machine.rotaryLimit ?? 0;
    const exceeds = limit > 0 && shifted.some(p => Math.abs(p.a) > limit);
    if (machine.unwindRotary && (exceeds || Math.abs(lastA) >= 360)) {
      turns = 0;
      shifted = positions;
      if (Math.abs(positions[0].a - lastA) > 180) cut.unwind = true;
    }
    positions = shifted;
    cut.positions = positions;
    cut.length = positions.reduce((sum, p) => sum + p.d, 0);
    cut.order = ++index;
    lastA = positions[positions.length - 1].a;
  }
  return sorted;
}

/**
 * Turns cuts into the sequence of moves the head makes, with real times.
 * Both the G-code writer and the 3D simulation read this list, so they match.
 *
 * Positions carry x (mm along the tube), a (rotary angle in degrees) and h
 * (height above the surface under the nozzle, in mm). `level` is the height of
 * the tube's top surface at the current rotation: maxRadius for round, varying
 * as a rectangular tube turns.
 */

const moveTime = (dx, da, dz, machine) => Math.max(
  Math.abs(dx) / machine.rapidX,
  Math.abs(da) / machine.rapidA,
  Math.abs(dz) / machine.rapidZ,
) * 60;

/**
 * Returns { steps, duration }.
 * step.type: travel | approach | probe | lift | pierce | lower | cut | retract
 */
export function buildSteps(cuts, machine, process, profile) {
  const { head } = machine;
  const top = profile.at(0).z;
  const clearance = profile.maxRadius + head.clearance;
  const capacitive = Boolean(head.capacitiveFollow);
  const useTouchOff = Boolean(head.touchOff) && !capacitive;
  const steps = [];
  let time = 0;
  let at = { x: 0, a: 0, h: clearance - top };
  let level = top;

  const push = (type, to, dt, extra = {}) => {
    const t0 = time;
    time += dt;
    steps.push({ type, from: { ...at }, to: { ...to }, level, t0, t1: time, ...extra });
    at = { ...to };
  };

  cuts.forEach((cut, op) => {
    if (cut.error || !cut.positions?.length) return;
    const start = cut.positions[0];
    const startLevel = start.r;
    const safeH = clearance - startLevel;

    // Rapid to the pierce point at clearance height.
    const travelTo = { x: start.x, a: start.a, h: safeH };
    const travelTime = moveTime(start.x - at.x, start.a - at.a, (startLevel + safeH) - (level + at.h), machine);
    level = startLevel;
    push('travel', travelTo, travelTime, { op, unwind: Boolean(cut.unwind) });

    if (useTouchOff) {
      // Drop near the surface before probing, then touch and lift to pierce height.
      const above = Math.min(safeH, head.pierceHeight + 8);
      if (above < safeH) push('approach', { ...at, h: above }, moveTime(0, 0, safeH - above, machine), { op });
      // Actual probe travel required from approach height to trip switch below surface.
      const requiredProbe = above + head.switchTravel;
      push('probe', { ...at, h: -head.switchTravel }, (requiredProbe / head.probeFeed) * 60, { op, requiredProbe });
      push('lift', { ...at, h: head.pierceHeight }, moveTime(0, 0, head.pierceHeight + head.switchTravel, machine), { op });
    } else {
      push('approach', { ...at, h: head.pierceHeight }, moveTime(0, 0, safeH - head.pierceHeight, machine), { op });
    }

    push('pierce', at, process.pierceDelay, { op, torch: true });
    if (head.pierceHeight !== head.cutHeight) {
      push('lower', { ...at, h: head.cutHeight }, (Math.abs(head.pierceHeight - head.cutHeight) / head.plungeFeed) * 60, { op, torch: true });
    }

    const safeFeed = Number.isFinite(process.feed) && process.feed > 0 ? process.feed : 1000;
    for (let i = 1; i < cut.positions.length; i++) {
      const p = cut.positions[i];
      if (!Number.isFinite(p.d) || p.d <= 0) continue;
      level = p.r;
      const d = Math.max(p.d, 1e-4);
      push('cut', { x: p.x, a: p.a, h: head.cutHeight }, (d / safeFeed) * 60, { op, torch: true, d });
    }

    const outH = clearance - level;
    push('retract', { ...at, h: outH }, moveTime(0, 0, outH - at.h, machine), { op });
  });

  return { steps, duration: time };
}

/** Where the head is at `time` seconds, for the 3D simulation. */
export function sampleSteps(steps, time) {
  if (!steps.length) return null;
  let lo = 0;
  let hi = steps.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (steps[mid].t1 < time) lo = mid + 1;
    else hi = mid;
  }
  const step = steps[lo];
  const span = step.t1 - step.t0;
  const t = span > 0 ? Math.min(1, Math.max(0, (time - step.t0) / span)) : 1;
  const mix = key => step.from[key] + (step.to[key] - step.from[key]) * t;
  return { index: lo, step, t, x: mix('x'), a: mix('a'), h: mix('h'), level: step.level, torch: Boolean(step.torch) };
}

/**
 * The machine's sequence of moves. The simulation plays these steps and the
 * G-code writer prints them, so what you watch is what gets exported.
 *
 * Height `h` is measured from the tube surface where the head referenced Z.
 */

const MIN_CUT_DIST = 1e-4;

export function buildSteps(cuts, machine, process, profile) {
  const { head } = machine;
  const clearance = Number.isFinite(head.clearance) && head.clearance > 0 ? head.clearance : 15;
  const switchTravel = Number.isFinite(head.switchTravel) && head.switchTravel >= 0 ? head.switchTravel : 0;
  const baseProbe = Number.isFinite(head.probeDistance) && head.probeDistance > 0 ? head.probeDistance : 60;
  const probeFeed = Number.isFinite(head.probeFeed) && head.probeFeed > 0 ? head.probeFeed : 600;
  const pierceHeight = Number.isFinite(head.pierceHeight) && head.pierceHeight >= 0 ? head.pierceHeight : 3.8;
  const cutHeight = Number.isFinite(head.cutHeight) && head.cutHeight >= 0 ? head.cutHeight : 1.5;
  const plungeFeed = Number.isFinite(head.plungeFeed) && head.plungeFeed > 0 ? head.plungeFeed : 1500;
  const rapidX = Number.isFinite(machine.rapidX) && machine.rapidX > 0 ? machine.rapidX : 10000;
  const rapidA = Number.isFinite(machine.rapidA) && machine.rapidA > 0 ? machine.rapidA : 7200;
  const rapidZ = Number.isFinite(machine.rapidZ) && machine.rapidZ > 0 ? machine.rapidZ : 5000;
  const cutFeed = Number.isFinite(process.feed) && process.feed > 0 ? process.feed : 1000;
  const pierceDelay = Number.isFinite(process.pierceDelay) && process.pierceDelay >= 0 ? process.pierceDelay : 0;

  const isLaser = machine.processKind === 'laser';
  const capacitive = isLaser && Boolean(head.capacitiveFollow);
  const qtplasmacManaged = machine.controller === 'linuxcnc' && !isLaser && Boolean(machine.qtplasmacOhmic);
  const useTouchOff = Boolean(head.touchOff) && !capacitive && !qtplasmacManaged;

  const steps = [];
  let time = 0;
  let at = { x: 0, a: 0, h: clearance };
  let level = profile.maxRadius;
  let probedOnce = false;

  const push = (type, op, to, seconds, extra = {}) => {
    const end = { ...at, ...to };
    steps.push({ type, op, t0: time, t1: time + seconds, from: at, to: end, level, ...extra });
    time += seconds;
    at = end;
  };
  const minutes = (distance, rate) => (Math.abs(distance) / Math.max(rate, 1e-3)) * 60;

  cuts.forEach((cut, op) => {
    if (cut.error) return;
    const [pierce, ...path] = cut.positions;
    const clear = clearance + profile.maxRadius - pierce.r;

    if (cut.unwind) {
      push('unwind', op, { a: pierce.a }, Math.max(minutes(pierce.a - at.a, rapidA), 0.05));
    }

    push('travel', op, { x: pierce.x, a: pierce.a }, Math.max(
      minutes(pierce.x - at.x, rapidX),
      minutes(pierce.a - at.a, rapidA),
      0.05,
    ));
    // Heights are relative to this pierce point from here on.
    at = { ...at, h: at.h + level - pierce.r };
    level = pierce.r;

    if (useTouchOff) {
      // On the first pierce after a machine-coordinate safeZ retract, account for any positive safeZ offset as well.
      const extraFirst = !probedOnce && Number.isFinite(machine.safeZ) && machine.safeZ > 0 ? machine.safeZ : 0;
      const requiredProbe = Math.ceil((at.h + extraFirst + switchTravel + 5) * 10) / 10;
      const probeDistance = Math.max(baseProbe, requiredProbe);
      push('probe', op, { h: -switchTravel }, minutes(at.h + switchTravel, probeFeed), { probeDistance, requiredProbe });
      probedOnce = true;
    }
    push('lift', op, { h: pierceHeight }, minutes(pierceHeight - at.h, rapidZ));
    push('pierce', op, {}, pierceDelay, { torch: true });
    push('lower', op, { h: cutHeight }, minutes(pierceHeight - cutHeight, plungeFeed), { torch: true });
    for (const p of path) {
      const nextH = cutHeight + p.r - pierce.r;
      const rawD = Number.isFinite(p.d) ? p.d : 0;
      if (rawD <= 1e-6 && Math.abs(p.x - at.x) <= 1e-6 && Math.abs(p.a - at.a) <= 1e-6 && Math.abs(nextH - at.h) <= 1e-6) {
        continue;
      }
      const d = Math.max(rawD, MIN_CUT_DIST);
      push('cut', op, { x: p.x, a: p.a, h: nextH }, minutes(d, cutFeed), { torch: true, d });
    }
    push('retract', op, { h: clear }, minutes(clear - at.h, rapidZ));
  });

  return { steps, duration: time };
}

/** Machine position at a moment in the program. */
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

/**
 * The machine's sequence of moves. The simulation plays these steps and the
 * G-code writer prints them, so what you watch is what gets exported.
 *
 * Height `h` is measured from the tube surface where the torch touched off.
 */

export function buildSteps(cuts, machine, process, profile) {
  const { head } = machine;
  const steps = [];
  let time = 0;
  let at = { x: 0, a: 0, h: head.clearance };
  let level = profile.maxRadius;

  const push = (type, op, to, seconds, extra = {}) => {
    const end = { ...at, ...to };
    steps.push({ type, op, t0: time, t1: time + seconds, from: at, to: end, level, ...extra });
    time += seconds;
    at = end;
  };
  const minutes = (distance, rate) => (Math.abs(distance) / Math.max(rate, 1)) * 60;

  cuts.forEach((cut, op) => {
    if (cut.error) return;
    const [pierce, ...path] = cut.positions;
    const clear = head.clearance + profile.maxRadius - pierce.r;

    if (cut.unwind) {
      push('unwind', op, { a: pierce.a }, Math.max(minutes(pierce.a - at.a, machine.rapidA), 0.05));
    }

    push('travel', op, { x: pierce.x, a: pierce.a }, Math.max(
      minutes(pierce.x - at.x, machine.rapidX),
      minutes(pierce.a - at.a, machine.rapidA),
      0.05,
    ));
    // Heights are relative to this pierce point from here on.
    at = { ...at, h: at.h + level - pierce.r };
    level = pierce.r;

    if (head.touchOff) {
      const requiredProbe = Math.ceil((at.h + head.switchTravel + 5) * 10) / 10;
      const probeDistance = Math.max(head.probeDistance, requiredProbe);
      push('probe', op, { h: -head.switchTravel }, minutes(at.h + head.switchTravel, head.probeFeed), { probeDistance, requiredProbe });
    }
    push('lift', op, { h: head.pierceHeight }, minutes(head.pierceHeight - at.h, machine.rapidZ));
    push('pierce', op, {}, process.pierceDelay, { torch: true });
    push('lower', op, { h: head.cutHeight }, minutes(head.pierceHeight - head.cutHeight, head.plungeFeed), { torch: true });
    for (const p of path) {
      push('cut', op, { x: p.x, a: p.a, h: head.cutHeight + p.r - pierce.r }, minutes(p.d, process.feed), { torch: true, d: p.d });
    }
    push('retract', op, { h: clear }, minutes(clear - at.h, machine.rapidZ));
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

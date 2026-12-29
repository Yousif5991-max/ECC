/** Things that would spoil the part or stop the machine, in plain words. */

import { openingMinWidth } from './shapes.mjs';
import { wrapS } from './profile.mjs';
import { CONTROLLERS } from './gcode.mjs';
import { MAX_TOTAL_CUTS } from './limits.mjs';
import { wallInMaterialRange } from './materials.mjs';

const DEG = 180 / Math.PI;

const CUT_ERRORS = {
  'wider-than-tube': 'This opening is wider than the tube. Make it narrower, or measure its width around the curve.',
  'mate-too-narrow': 'The mating tube is narrower than this one, so the saddle cannot close. Use a larger mating tube or a smaller offset.',
  'smaller-than-kerf': 'This opening is about as small as the cut itself. Make it larger.',
  'kerf-collapse': 'Kerf offset collapses or inverts this opening. Make it larger or reduce kerf.',
  'invalid-opening': 'This opening has invalid dimensions.',
};

function boxOf(profile, cut) {
  const pts = cut.path ?? cut.contour;
  const ds = pts.map(p => wrapS(profile, p.s - cut.centre.s));
  const xs = pts.map(p => p.x);
  return { s: cut.centre.s, half: Math.max(...ds.map(Math.abs)), x0: Math.min(...xs), x1: Math.max(...xs) };
}

/**
 * Least tube left between the two end cuts, all the way round. Each end reaching
 * far in is fine where the other leaves the tube long, as with parallel miters.
 */
function endGap(profile, ends) {
  let least = Infinity;
  for (let i = 0; i < 720; i++) {
    const s = (i / 720 - 0.5) * profile.perimeter;
    least = Math.min(least, ends.right.at(s) - ends.left.at(s));
  }
  return least;
}

export function runChecks({ job, machine, process, profile, ends, cuts, steps }, len) {
  const out = [];
  const seen = new Set();
  const add = (level, source, text) => {
    const key = `${source}|${text}`;
    if (!seen.has(key)) out.push({ level, source, text });
    seen.add(key);
  };

  for (const cut of cuts) if (cut.error) add('error', cut.source, CUT_ERRORS[cut.error] ?? cut.error);

  // Controller & rotary axis validation (#5)
  const post = CONTROLLERS[machine.controller];
  if (post && !post.allowedRotaries.includes(machine.rotaryWord)) {
    if (machine.controller === 'grbl') {
      add('error', 'machine', `GRBL 1.1 only supports rotary axis Y (not ${machine.rotaryWord}).`);
    } else if (machine.controller === 'linuxcnc') {
      add('error', 'machine', `LinuxCNC (QtPlasmaC) requires an angular rotary axis (A, B, or C), not ${machine.rotaryWord}.`);
    } else {
      add('error', 'machine', `Controller ${post.name} does not support rotary axis ${machine.rotaryWord}.`);
    }
  }

  // Head height cross-checks (#22)
  const { head } = machine;
  if (head.pierceHeight < head.cutHeight) {
    add('error', 'head', `Pierce height (${len(head.pierceHeight)}) must be at least cut height (${len(head.cutHeight)}).`);
  }
  if (head.clearance <= head.pierceHeight) {
    add('error', 'head', `Clearance (${len(head.clearance)}) must be greater than pierce height (${len(head.pierceHeight)}).`);
  }

  const { tube } = job;
  const reach = tube.length + 2 * machine.leadIn;
  if (reach > machine.travelX) {
    add('error', 'tube', `The part needs ${len(reach)} of travel and the machine has ${len(machine.travelX)}.`);
  }
  if (endGap(profile, ends) < process.kerf) {
    add('error', 'tube', 'The two end cuts run into each other. Make the tube longer.');
  }

  // Total cuts cap (#26)
  const tooManyCuts = cuts.length > MAX_TOTAL_CUTS;
  if (tooManyCuts) {
    add('error', 'tube', `Too many cuts (${cuts.length}); maximum allowed is ${MAX_TOTAL_CUTS}.`);
  }

  // Chuck keep-out validation (#1)
  const keepOut = machine.chuckKeepOut ?? 0;
  if (keepOut > 0) {
    const chuckLeft = machine.chuck !== 'right';
    for (const cut of cuts) {
      if (cut.error) continue;
      const pts = cut.path ?? cut.contour ?? [];
      const hits = chuckLeft
        ? pts.some(p => p.x < keepOut)
        : pts.some(p => p.x > tube.length - keepOut);
      if (hits) {
        add('error', cut.source, `Enters the ${len(keepOut)} chuck keep-out zone.`);
      }
    }
  }

  // Rotary travel limit validation (#6)
  const rotaryLimit = machine.rotaryLimit ?? 0;
  if (rotaryLimit > 0) {
    let maxA = 0;
    for (const cut of cuts) {
      if (cut.error || !cut.positions) continue;
      for (const p of cut.positions) maxA = Math.max(maxA, Math.abs(p.a));
    }
    if (maxA > rotaryLimit) {
      add('error', 'machine', `Rotary travel reaches ${Math.round(maxA)}\u00b0, exceeding the ${rotaryLimit}\u00b0 limit.`);
    }
  }

  // Dynamic probe distance check (#4)
  if (head.touchOff && steps?.length) {
    let maxRequired = 0;
    for (const step of steps) {
      if (step.type === 'probe' && step.requiredProbe) {
        maxRequired = Math.max(maxRequired, step.requiredProbe);
      }
    }
    if (maxRequired > head.probeDistance) {
      add('warn', 'head', `Search distance (${len(head.probeDistance)}) is shorter than the ${len(maxRequired)} needed to reach the lowest face; G-code automatically extends probe travel.`);
    }
  }

  // Stock allowance note when end-cut lead-ins extend outside [0, length] (#4)
  let extraLeft = 0;
  let extraRight = 0;
  for (const cut of cuts) {
    if (cut.error || cut.kind !== 'end' || !cut.path) continue;
    for (const p of cut.path) {
      if (p.x < 0) extraLeft = Math.max(extraLeft, -p.x);
      if (p.x > tube.length) extraRight = Math.max(extraRight, p.x - tube.length);
    }
  }
  if (extraLeft > 0.1 || extraRight > 0.1) {
    const sides = [];
    if (extraLeft > 0.1) sides.push(`${len(Math.ceil(extraLeft))} on the left`);
    if (extraRight > 0.1) sides.push(`${len(Math.ceil(extraRight))} on the right`);
    add('info', 'tube', `End-cut lead-in probing extends into scrap; leave at least ${sides.join(' and ')} of extra stock.`);
  }

  // Opening bounds, end-cut collision, and pairwise overlap checks (blocking error #3)
  const openings = cuts.filter(c => c.kind === 'opening' && !c.error);
  const boxes = openings.map(cut => boxOf(profile, cut));
  openings.forEach((cut, i) => {
    const pts = cut.path ?? cut.contour;
    if (pts.some(p => p.x < 0 || p.x > tube.length)) {
      add('error', cut.source, 'Extends outside the tube length.');
    }
    for (const side of ['left', 'right']) {
      const inside = side === 'left' ? 1 : -1;
      const gap = Math.min(...pts.map(p => inside * (p.x - ends[side].at(p.s))));
      if (gap < process.kerf) add('error', cut.source, `Runs into the ${side} end cut.`);
    }
    if (!tooManyCuts) {
      for (let k = i + 1; k < openings.length; k++) {
        const a = boxes[i];
        const b = boxes[k];
        const apart = Math.abs(wrapS(profile, a.s - b.s)) >= a.half + b.half || a.x0 >= b.x1 || b.x0 >= a.x1;
        if (!apart) add('error', cut.source, 'Overlaps another opening.');
      }
    }
  });

  // Opening quality & geometry warnings (#21)
  for (const opening of job.openings) {
    if (opening.type === 'slot' && opening.length < opening.width) {
      add('warn', opening.id, 'Slot length is shorter than its width. Swap length and width or rotate it 90\u00b0.');
    }
    if (opening.type === 'branch' && profile.kind === 'rect') {
      add('warn', opening.id, 'Branch hole intersection assumes a flat face on rectangular tube; verify fit near corners.');
    }
    const narrow = openingMinWidth(opening);
    if (narrow > process.kerf * 1.2 && narrow < tube.wall * 1.5) {
      add('warn', opening.id, `Under 1.5 times the ${len(tube.wall)} wall. Plasma openings this small usually come out tapered.`);
    }
  }

  // Material wall-thickness table range warning (#25)
  const wallRange = wallInMaterialRange(tube);
  if (!wallRange.inRange) {
    add('warn', 'tube', `Wall thickness (${len(tube.wall)}) is outside the ${wallRange.materialName} cut table (${len(wallRange.min)}\u2013${len(wallRange.max)}). Check your cut chart.`);
  }

  // Rectangular tube bevel angle check (#17)
  if (profile.kind === 'rect') {
    let worst = 0;
    for (const cut of cuts) {
      for (const p of cut.contour ?? []) {
        worst = Math.max(worst, Math.abs(profile.at(p.s).heading - profile.polar(p.s).phi) * DEG);
      }
    }
    if (worst > 45) {
      add('warn', 'tube', `Edges are up to ${Math.round(worst)}\u00b0 off square near the corners — severe bevel angle on rectangular tube.`);
    } else if (worst > 10) {
      add('info', 'tube', `Edges are up to ${Math.round(worst)}\u00b0 off square near the corners, because the torch points at the centre of the tube.`);
    }
  }

  const rank = { error: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

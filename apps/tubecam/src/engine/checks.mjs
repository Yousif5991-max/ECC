/** Things that would spoil the part or stop the machine, in plain words. */

import { openingMinWidth } from './shapes.mjs';
import { wrapS } from './profile.mjs';

const DEG = 180 / Math.PI;

const CUT_ERRORS = {
  'wider-than-tube': 'This opening is wider than the tube. Make it narrower, or measure its width around the curve.',
  'mate-too-narrow': 'The mating tube is narrower than this one, so the saddle cannot close. Use a larger mating tube or a smaller offset.',
  'smaller-than-kerf': 'This opening is about as small as the cut itself. Make it larger.',
};

function boxOf(profile, cut) {
  const ds = cut.contour.map(p => p.s - cut.centre.s);
  const xs = cut.contour.map(p => p.x);
  return { s: cut.centre.s, half: Math.max(...ds.map(Math.abs)), x0: Math.min(...xs), x1: Math.max(...xs) };
}

export function runChecks({ job, machine, process, profile, ends, cuts }, len) {
  const out = [];
  const seen = new Set();
  const add = (level, source, text) => {
    const key = `${source}|${text}`;
    if (!seen.has(key)) out.push({ level, source, text });
    seen.add(key);
  };

  for (const cut of cuts) if (cut.error) add('error', cut.source, CUT_ERRORS[cut.error] ?? cut.error);

  const { tube } = job;
  const reach = tube.length + 2 * machine.leadIn;
  if (reach > machine.travelX) {
    add('error', 'tube', `The part needs ${len(reach)} of travel and the machine has ${len(machine.travelX)}.`);
  }
  if (ends.left.depth.max + ends.right.depth.max > tube.length) {
    add('error', 'tube', 'The two end cuts cross each other. Make the tube longer.');
  }

  const openings = cuts.filter(c => c.kind === 'opening' && !c.error);
  const boxes = openings.map(cut => boxOf(profile, cut));
  openings.forEach((cut, i) => {
    for (const side of ['left', 'right']) {
      const inside = side === 'left' ? 1 : -1;
      const gap = Math.min(...cut.contour.map(p => inside * (p.x - ends[side].at(p.s))));
      if (gap < process.kerf) add('warn', cut.source, `Runs into the ${side} end cut.`);
    }
    for (let k = i + 1; k < openings.length; k++) {
      const a = boxes[i];
      const b = boxes[k];
      const apart = Math.abs(wrapS(profile, a.s - b.s)) >= a.half + b.half || a.x0 >= b.x1 || b.x0 >= a.x1;
      if (!apart) add('warn', cut.source, 'Overlaps another opening.');
    }
  });

  for (const opening of job.openings) {
    const narrow = openingMinWidth(opening);
    if (narrow > process.kerf * 1.2 && narrow < tube.wall * 1.5) {
      add('warn', opening.id, `Under 1.5 times the ${len(tube.wall)} wall. Plasma openings this small usually come out tapered.`);
    }
  }

  if (profile.kind === 'rect') {
    let worst = 0;
    for (const cut of cuts) {
      for (const p of cut.contour ?? []) {
        worst = Math.max(worst, Math.abs(profile.at(p.s).heading - profile.polar(p.s).phi) * DEG);
      }
    }
    if (worst > 10) {
      add('info', 'tube', `Edges are up to ${Math.round(worst)}\u00b0 off square near the corners, because the torch points at the centre of the tube.`);
    }
  }

  const rank = { error: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

/** Things that would spoil the part or stop the machine, in plain words. */

import { openingMinWidth } from './shapes.mjs';
import { wrapS } from './profile.mjs';
import { CONTROLLERS, validateCustomCode } from './gcode.mjs';
import { MAX_TOTAL_CUTS } from './limits.mjs';
import { ASSIST_GASES, wallInMaterialRange } from './materials.mjs';

const DEG = 180 / Math.PI;
const MAX_VALID_FEED = 1e6;

const CUT_ERRORS = {
  'wider-than-tube': 'This opening is wider than the tube. Make it narrower, or measure its width around the curve.',
  'mate-too-narrow': 'The mating tube is narrower than this one, so the saddle cannot close. Use a larger mating tube or a smaller offset.',
  'smaller-than-kerf': 'This opening is about as small as the cut itself. Make it larger.',
  'kerf-collapse': 'Kerf offset collapses or inverts this opening. Make it larger or reduce kerf.',
  'invalid-opening': 'This opening has invalid dimensions.',
  'invalid-end-angle': 'End cut angle is out of range (miter 0–75°, saddle 30–90°).',
  'invalid-end-type': 'Unsupported end cut type. Use straight, miter, saddle, or none.',
  'too-many-cuts': `Too many cuts; maximum allowed is ${MAX_TOTAL_CUTS}.`,
};

function boxOfPoints(profile, centreS, pts) {
  const ds = pts.map(p => wrapS(profile, p.s - centreS));
  const xs = pts.map(p => p.x);
  return { s: centreS, half: Math.max(...ds.map(Math.abs)), x0: Math.min(...xs), x1: Math.max(...xs) };
}

function boxesOverlap(profile, a, b) {
  const sGap = Math.abs(wrapS(profile, a.s - b.s));
  return !(sGap >= a.half + b.half || a.x0 >= b.x1 || b.x0 >= a.x1);
}

function boxGap(profile, a, b) {
  const ds = Math.max(0, Math.abs(wrapS(profile, a.s - b.s)) - (a.half + b.half));
  const dx = Math.max(0, Math.max(a.x0 - b.x1, b.x0 - a.x1));
  return Math.hypot(ds, dx);
}

const isPos = v => typeof v === 'number' && Number.isFinite(v) && v > 0;
const isNonNeg = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const strTrim = v => (typeof v === 'string' ? v.trim() : '');

export function runChecks({ job, machine, process, profile, ends, cuts, steps }, len) {
  const out = [];
  const seen = new Set();
  const add = (level, source, text) => {
    const key = `${source}|${text}`;
    if (!seen.has(key)) out.push({ level, source, text });
    seen.add(key);
  };

  for (const cut of cuts) if (cut.error) add('error', cut.source, CUT_ERRORS[cut.error] ?? cut.error);

  const capacitive = Boolean(machine.head?.capacitiveFollow);

  // Controller, units, rotary axis, and custom laser/follower M-code validation
  const post = CONTROLLERS[machine.controller];
  if (!post) {
    add('error', 'machine', `Unknown controller: ${machine.controller}.`);
  } else if (!post.allowedRotaries.includes(machine.rotaryWord)) {
    if (machine.controller === 'grbl') {
      add('error', 'machine', `GRBL 1.1 only supports rotary axis Y (not ${machine.rotaryWord}).`);
    } else if (machine.controller === 'linuxcnc') {
      add('error', 'machine', `LinuxCNC requires an angular rotary axis (A, B, or C), not ${machine.rotaryWord}.`);
    } else {
      add('error', 'machine', `Controller ${post.name} does not support rotary axis ${machine.rotaryWord}.`);
    }
  }
  if (machine.units !== 'mm' && machine.units !== 'in') {
    add('error', 'machine', `Unsupported machine units: ${machine.units}. Use mm or in.`);
  }
  if (machine.rotaryUnits !== 'deg' && machine.rotaryUnits !== 'mm') {
    add('error', 'machine', `Unsupported rotary units: ${machine.rotaryUnits}. Use deg or mm.`);
  }
  if (machine.safeZ !== null && machine.safeZ !== undefined && !Number.isFinite(machine.safeZ)) {
    add('error', 'machine', 'Safe machine Z must be a finite number or left blank.');
  }

  for (const kind of ['torchOn', 'torchOff', 'thcOn', 'thcOff']) {
    const err = validateCustomCode(kind, machine[kind]);
    if (err) add('error', 'machine', err);
  }
  if (post) {
    const effOn = (strTrim(machine.torchOn) || post.on).toUpperCase();
    const effOff = (strTrim(machine.torchOff) || post.off).toUpperCase();
    if (effOn === effOff) {
      add('error', 'machine', `Laser off ("${effOff}") cannot be the same as laser on ("${effOn}").`);
    }
  }

  // Numeric machine & head parameter validation
  if (!isPos(machine.travelX)) add('error', 'machine', 'X travel must be a positive number.');
  if (!isPos(machine.rapidX)) add('error', 'machine', 'X rapid speed must be a positive number.');
  if (!isPos(machine.rapidA)) add('error', 'machine', 'Rotary rapid speed must be a positive number.');
  if (!isPos(machine.rapidZ)) add('error', 'machine', 'Z rapid speed must be a positive number.');
  if (!isNonNeg(machine.leadIn)) add('error', 'machine', 'Lead-in must be zero or positive.');
  if (!isNonNeg(machine.overcut)) add('error', 'machine', 'Overcut must be zero or positive.');
  if (machine.leadOut !== undefined && !isNonNeg(machine.leadOut)) add('error', 'machine', 'Lead-out must be zero or positive.');
  if (machine.chuckKeepOut !== undefined && !isNonNeg(machine.chuckKeepOut)) add('error', 'machine', 'Chuck keep-out must be zero or positive.');
  if (machine.workpieceOffsetX !== undefined && !isNonNeg(machine.workpieceOffsetX)) {
    add('error', 'machine', 'Workpiece X offset from chuck must be zero or positive.');
  }
  if (machine.rotaryLimit !== undefined && !isNonNeg(machine.rotaryLimit)) add('error', 'machine', 'Rotary limit must be zero or positive.');

  const { head } = machine;
  if (!isNonNeg(head.cutHeight)) add('error', 'head', 'Cut height must be zero or positive.');
  if (!isNonNeg(head.pierceHeight)) add('error', 'head', 'Pierce height must be zero or positive.');
  if (!isPos(head.clearance)) add('error', 'head', 'Clearance must be a positive number.');
  if (!isNonNeg(head.switchTravel)) add('error', 'head', 'Switch travel must be zero or positive.');
  if (!isPos(head.probeFeed)) add('error', 'head', 'Probe feed must be a positive number.');
  if (!isPos(head.probeDistance)) add('error', 'head', 'Probe search distance must be a positive number.');
  if (!isPos(head.plungeFeed)) add('error', 'head', 'Plunge feed must be a positive number.');

  // Process parameter validation (Fiber Laser)
  if (!isPos(process.feed) || process.feed < 1 || process.feed > MAX_VALID_FEED) {
    add('error', 'tube', `Cutting feed rate must be between 1 and ${MAX_VALID_FEED} mm/min.`);
  }
  if (!isNonNeg(process.kerf)) add('error', 'tube', 'Kerf width must be zero or positive.');
  if (!isNonNeg(process.pierceDelay)) add('error', 'tube', 'Pierce delay must be zero or positive.');
  const pwr = process.laserPower;
  if (pwr !== undefined && (!Number.isFinite(pwr) || pwr < 1 || pwr > 100)) {
    add('error', 'tube', 'Laser power must be between 1% and 100%.');
  }
  if (process.assistGas !== undefined && !ASSIST_GASES.includes(process.assistGas)) {
    add('error', 'tube', `Unsupported assist gas: ${process.assistGas}. Use N2, O2, or Air.`);
  }

  // Head height cross-checks
  if (isNonNeg(head.pierceHeight) && isNonNeg(head.cutHeight) && head.pierceHeight < head.cutHeight) {
    add('error', 'head', `Pierce height (${len(head.pierceHeight)}) must be at least cut height (${len(head.cutHeight)}).`);
  }
  if (isPos(head.clearance) && isNonNeg(head.pierceHeight) && head.clearance <= head.pierceHeight) {
    add('error', 'head', `Clearance (${len(head.clearance)}) must be greater than pierce height (${len(head.pierceHeight)}).`);
  }

  // Capacitive follower vs programmatic Z height-following conflict warning
  const hasActiveFollower = Boolean(strTrim(machine.thcOn)) || capacitive;
  if (hasActiveFollower && head.followHeight) {
    add('warn', 'head', 'Both capacitive height follower and programmed Z height-following are active; turn off Z height-following so the controller manages standoff cleanly.');
  }

  // Mach3 G31 silent probe miss reminder
  if (machine.controller === 'mach' && head.touchOff && !capacitive) {
    add('warn', 'head', 'Mach3 G31 does not alarm if the probe misses the tube; verify probe trip or use G28.1 home-switch touch-off.');
  }

  const { tube } = job;
  if ((tube.shape === 'rect' || tube.shape === 'square') && tube.corner !== undefined && !Number.isFinite(tube.corner)) {
    add('error', 'tube', 'Tube corner radius must be a finite number.');
  }

  // Actual X travel span including compensated paths, lead-ins, overcuts, lead-outs, and negative X
  let minX = 0;
  let maxX = tube.length;
  for (const cut of cuts) {
    if (cut.error) continue;
    for (const p of cut.path ?? []) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
    }
    for (const p of cut.positions ?? []) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
    }
  }
  const reach = Math.max(tube.length + 2 * (isNonNeg(machine.leadIn) ? machine.leadIn : 0), maxX - minX);
  if (isPos(machine.travelX) && reach > machine.travelX) {
    add('error', 'tube', `The part needs ${len(reach)} of travel and the machine has ${len(machine.travelX)}.`);
  }

  // Check end-cut separation at matching circumferential positions (allows parallel 45-degree miters)
  let minEndGap = Infinity;
  for (let i = 0; i < 180; i++) {
    const s = (i / 180 - 0.5) * profile.perimeter;
    minEndGap = Math.min(minEndGap, ends.right.at(s) - ends.left.at(s));
  }
  if (minEndGap < -1e-6) {
    add('error', 'tube', 'The two end cuts cross each other. Make the tube longer.');
  }

  // Total cuts cap
  const tooManyCuts = cuts.length > MAX_TOTAL_CUTS;
  if (tooManyCuts) {
    add('error', 'tube', `Too many cuts (${cuts.length}); maximum allowed is ${MAX_TOTAL_CUTS}.`);
  }

  // Chuck keep-out validation (accounting for workpieceOffsetX from chuck jaws)
  const keepOut = isNonNeg(machine.chuckKeepOut) ? machine.chuckKeepOut : 0;
  const offsetX = isNonNeg(machine.workpieceOffsetX) ? machine.workpieceOffsetX : 0;
  if (keepOut > 0) {
    const chuckLeft = machine.chuck !== 'right';
    for (const cut of cuts) {
      if (cut.error) continue;
      const pts = cut.path ?? cut.contour ?? [];
      const hits = chuckLeft
        ? pts.some(p => p.x + offsetX < keepOut)
        : pts.some(p => tube.length - p.x + offsetX < keepOut);
      if (hits) {
        add('error', cut.source, `Enters the ${len(keepOut)} chuck keep-out zone.`);
      }
    }
  }

  // Rotary travel limit validation
  const rotaryLimit = isNonNeg(machine.rotaryLimit) ? machine.rotaryLimit : 0;
  if (rotaryLimit > 0) {
    let maxA = 0;
    for (const cut of cuts) {
      if (cut.error || !cut.positions) continue;
      for (const p of cut.positions) maxA = Math.max(maxA, Math.abs(p.a));
    }
    if (maxA > rotaryLimit) {
      add('error', 'machine', `Rotary travel reaches ${Math.round(maxA)}°, exceeding the ${rotaryLimit}° limit.`);
    }
  }

  // Rotary & Z cutting-speed demand vs machine rapid limits
  if (steps?.length && isPos(machine.rapidA) && isPos(machine.rapidZ)) {
    let maxRotaryDegMin = 0;
    let maxZMmMin = 0;
    for (const step of steps) {
      if (step.type !== 'cut') continue;
      const dt = step.t1 - step.t0;
      if (dt <= 0) continue;
      maxRotaryDegMin = Math.max(maxRotaryDegMin, (Math.abs(step.to.a - step.from.a) / dt) * 60);
      maxZMmMin = Math.max(maxZMmMin, (Math.abs(step.to.h - step.from.h) / dt) * 60);
    }
    if (maxRotaryDegMin > machine.rapidA) {
      add('warn', 'machine', `Cutting rotary speed (${Math.round(maxRotaryDegMin)} °/min) exceeds rotary rapid limit (${machine.rapidA} °/min); reduce feed rate on small-diameter tubes.`);
    }
    if (maxZMmMin > machine.rapidZ) {
      add('warn', 'machine', `Cutting Z speed (${Math.round(maxZMmMin)} mm/min) exceeds Z rapid limit (${machine.rapidZ} mm/min).`);
    }
  }

  // Dynamic probe distance check (when mechanical touch-off is explicitly used)
  if (head.touchOff && !capacitive && steps?.length && isPos(head.probeDistance)) {
    let maxRequired = 0;
    for (const step of steps) {
      if (step.type === 'probe' && step.requiredProbe) {
        maxRequired = Math.max(maxRequired, step.requiredProbe);
      }
    }
    if (maxRequired > head.probeDistance) {
      add('error', 'head', `Probe search distance (${len(head.probeDistance)}) is shorter than required travel (${len(Math.ceil(maxRequired))}) to reach the tube.`);
    }
  }

  // Stock allowance notice when end-cut lead-in extends past tube ends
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
    add('info', 'tube', `End-cut lead-in extends into scrap; leave at least ${sides.join(' and ')} of extra stock.`);
  }

  // Opening bounds, end-cut collision, and pairwise overlap checks (both nominal contour AND kerf-compensated path)
  const openings = cuts.filter(c => c.kind === 'opening' && !c.error);
  const pathBoxes = openings.map(cut => boxOfPoints(profile, cut.centre.s, cut.path ?? cut.contour));
  const nominalBoxes = openings.map(cut => boxOfPoints(profile, cut.centre.s, cut.contour ?? cut.path));
  const effKerf = isNonNeg(process.kerf) ? process.kerf : 0;
  const thinWebLimit = Math.max(2, tube.wall);
  openings.forEach((cut, i) => {
    const pts = cut.path ?? cut.contour;
    if (pts.some(p => p.x < 0 || p.x > tube.length)) {
      add('error', cut.source, 'Extends outside the tube length.');
    }
    for (const side of ['left', 'right']) {
      const inside = side === 'left' ? 1 : -1;
      const gap = Math.min(...pts.map(p => inside * (p.x - ends[side].at(p.s))));
      if (gap < effKerf) add('error', cut.source, `Runs into the ${side} end cut.`);
      else if (gap < thinWebLimit) add('warn', cut.source, `Thin web (${len(gap)}) between opening and ${side} end cut — risk of heat distortion.`);
    }
    if (!tooManyCuts) {
      for (let k = i + 1; k < openings.length; k++) {
        if (boxesOverlap(profile, nominalBoxes[i], nominalBoxes[k]) || boxesOverlap(profile, pathBoxes[i], pathBoxes[k])) {
          add('error', cut.source, 'Overlaps another opening.');
        } else {
          const web = boxGap(profile, nominalBoxes[i], nominalBoxes[k]);
          if (web < thinWebLimit) {
            add('warn', cut.source, `Thin web (${len(web)}) between adjacent openings — risk of heat distortion.`);
          }
        }
      }
    }
  });

  // Opening quality & geometry warnings
  for (const opening of job.openings) {
    if (opening.type === 'slot' && opening.length < opening.width) {
      add('warn', opening.id, 'Slot length is shorter than its width. Swap length and width or rotate it 90°.');
    }
    if (opening.type === 'branch' && profile.kind === 'rect') {
      add('warn', opening.id, 'Branch hole intersection assumes a flat face on rectangular tube; verify fit near corners.');
    }
    const narrow = openingMinWidth(opening);
    if (narrow > effKerf * 1.2 && narrow < tube.wall * 1.5) {
      add('warn', opening.id, `Small fiber-laser feature (under 1.5× the ${len(tube.wall)} wall) — reduce speed/power or use center pierce to avoid heat buildup.`);
    }
  }

  // Back-wall burn-through / internal-slag risk warning for small-bore tubes or high-power thin-wall cuts
  const bore = (profile.kind === 'round' ? tube.od : Math.min(tube.width, tube.shape === 'square' ? tube.width : tube.height)) - 2 * tube.wall;
  const kw = process.laserPowerKw ?? machine.laserPowerKw ?? 2;
  if (cuts.some(c => !c.error) && (bore <= 35 || (bore <= 55 && tube.wall <= 2) || (kw >= 3 && tube.wall <= 2))) {
    add('warn', 'tube', `Back-wall burn-through and internal slag risk (small bore ${len(Math.max(0, bore))} or high power on thin wall) — use internal anti-spatter/purge or reduce duty cycle.`);
  }

  // Material wall-thickness table range warning
  const wallRange = wallInMaterialRange(tube, kw);
  if (!wallRange.inRange) {
    add('warn', 'tube', `Wall thickness (${len(tube.wall)}) is outside the ${wallRange.materialName} ${wallRange.powerKw} kW cut table (${len(wallRange.min)}–${len(wallRange.max)}). Check your cut chart.`);
  }

  // Rectangular tube bevel angle check
  if (profile.kind === 'rect') {
    let worst = 0;
    for (const cut of cuts) {
      for (const p of cut.contour ?? []) {
        worst = Math.max(worst, Math.abs(profile.at(p.s).heading - profile.polar(p.s).phi) * DEG);
      }
    }
    if (worst > 45) {
      add('warn', 'tube', `Edges are up to ${Math.round(worst)}° off square near the corners — severe bevel angle on rectangular tube.`);
    } else if (worst > 10) {
      add('info', 'tube', `Edges are up to ${Math.round(worst)}° off square near the corners, because the head points at the centre of the tube.`);
    }
  }

  const rank = { error: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

/**
 * Prints the program for a controller.
 *
 * GRBL/grblHAL/LinuxCNC/Mach cutting moves use G93 inverse-time feed: F is
 * feed / distance, so the torch keeps the same speed over the metal whether X,
 * the rotary or both are moving.
 * Starfire (SF-2100 / EIA) defaults to G94 units/min with surface-speed
 * compensation and supports G93 inverse-time as a configurable option.
 */

import { CONTROLLERS } from './defaults.mjs';
import { GcodeSafetyError, validateBeforeEmit } from './safety.mjs';

export { CONTROLLERS };

const RAD = Math.PI / 180;

const TYPE_NAMES = {
  straight: 'straight', miter: 'miter', saddle: 'saddle',
  hole: 'hole', slot: 'slot', rect: 'rectangle', polygon: 'polygon', branch: 'branch hole',
};

/** Controllers expect plain ASCII comments without nested brackets. */
const comment = text => `(${text.replace(/[^\x20-\x7e]/g, '').replace(/[()]/g, '')})`;

export function sizeText(tube) {
  if (tube.shape === 'round') return `round ${tube.od} x ${tube.wall}`;
  if (tube.shape === 'square') return `square ${tube.width} x ${tube.wall}`;
  return `rectangular ${tube.width} x ${tube.height} x ${tube.wall}`;
}

/** Text for lengths, rates and rotary positions in the machine's own units. */
function formats(machine, profile) {
  const inch = machine.units === 'in';
  const scale = inch ? 1 / 25.4 : 1;
  const digits = inch ? 4 : 3;
  const turn = machine.rotaryReverse ? -1 : 1;
  const fixed = (v, d) => {
    const text = v.toFixed(d);
    return Number(text) === 0 ? (0).toFixed(d) : text;
  };
  const len = v => fixed(v * scale, digits);
  return {
    inch, fixed, len,
    rate: v => fixed(v * scale, inch ? 1 : 0),
    rotary: a => (machine.rotaryUnits === 'mm' ? len(turn * a * RAD * profile.maxRadius) : fixed(turn * a, 3)),
  };
}

/** Format dwell P parameter according to controller conventions. */
function formatDwell(controller, delay, dwellUnits = 's') {
  if (controller === 'mach') {
    if (dwellUnits === 'ms') return String(Math.round(delay * 1000));
    return Number.isInteger(delay) ? delay.toFixed(1) : String(delay);
  }
  return String(delay);
}

/** What the operator should know before starting, at the top of the file. */
function notes(job, machine, process, cuts) {
  const word = machine.rotaryWord;
  const post = Object.hasOwn(CONTROLLERS, machine.controller) ? CONTROLLERS[machine.controller] : null;
  const name = typeof job?.name === 'string' && job.name.trim() ? job.name : 'part';
  const out = [
    `TubeCAM - ${name}`,
    `Tube ${sizeText(job.tube)} mm, part length ${job.tube.length} mm`,
    `X0 is the left tip of the part. ${word}0 is the top of the tube. Set work zeros in G54.`,
    machine.head.touchOff
      ? 'Z is set by touch-off at every pierce. Park the head clear of the tube.'
      : 'Set Z0 on the top of the tube before starting.',
  ];
  if (post && !post.dwell) out.push(`Set PIERCE_DELAY to ${process.pierceDelay} s in the QtPlasmaC material.`);
  let extraLeft = 0;
  let extraRight = 0;
  for (const cut of cuts) {
    if (cut.error || !cut.path) continue;
    for (const p of cut.path) {
      if (p.x < 0) extraLeft = Math.max(extraLeft, -p.x);
      if (p.x > job.tube.length) extraRight = Math.max(extraRight, p.x - job.tube.length);
    }
  }
  if (extraLeft > 0.1 || extraRight > 0.1) {
    const parts = [];
    if (extraLeft > 0.1) parts.push(`${Math.ceil(extraLeft)} mm past left end`);
    if (extraRight > 0.1) parts.push(`${Math.ceil(extraRight)} mm past right end`);
    out.push(`Stock allowance: allow at least ${parts.join(' and ')} for lead-in and touch-off.`);
  }
  return out;
}

export function writeGcode(plan, { strict = false } = {}) {
  const { job, machine, process, profile, cuts, steps } = plan;
  const post = machine?.controller && Object.hasOwn(CONTROLLERS, machine.controller) ? CONTROLLERS[machine.controller] : null;
  if (!post) {
    const program = { lines: [], extension: 'nc' };
    const validation = validateBeforeEmit(plan, program, { strict });
    if (strict) throw new GcodeSafetyError(validation.errors);
    return { ...program, validation };
  }
  const isStarfire = machine.controller === 'starfire';
  const sf = isStarfire
    ? {
        model: 'SF-2100C',
        feedMode: 'G94',
        dwellMode: 'G04P',
        lineNumbers: false,
        endCode: 'M30',
        kerfCancel: true,
        ...machine.starfire,
      }
    : null;
  const { inch, fixed, len, rate, rotary } = formats(machine, profile);
  const scale = inch ? 1 / 25.4 : 1;
  const word = machine.rotaryWord;
  const torchOn = machine.torchOn?.trim() || post.on;
  const torchOff = machine.torchOff?.trim() || post.off;
  const thcOn = machine.thcOn?.trim() || '';
  const thcOff = machine.thcOff?.trim() || '';

  const lines = [];
  const add = (text, step) => lines.push({
    text, op: step?.op ?? -1, t0: step?.t0 ?? 0, t1: step?.t1 ?? 0,
  });

  for (const text of notes(job, machine, process, cuts)) add(comment(text));
  if (isStarfire && sf.dwellMode === 'internal' && process.pierceDelay > 0) {
    add(comment(`Starfire ${sf.model}: internal M07 pierce timer (${process.pierceDelay} s).`));
  }
  for (const text of post.setup) add(text);
  // Emit units before path-blending tolerance so G64 P matches G20/G21.
  if (isStarfire) {
    add(`${inch ? 'G20' : 'G21'} G90${sf.kerfCancel !== false ? ' G40' : ''} G94`);
    add('G54');
  } else {
    add(`${inch ? 'G20' : 'G21'} G90 G94`);
    add('G54');
    if (machine.controller === 'linuxcnc') add(inch ? 'G64 P0.002' : 'G64 P0.05');
    else if (machine.controller === 'mach') add('G64');
  }

  const last = {};
  const emitAxes = pos => {
    const out = [];
    const emitted = new Set();
    for (const [key, text] of pos) {
      if (last[key] !== text) {
        out.push(`${key}${text}`);
        last[key] = text;
        emitted.add(key);
      }
    }
    return { move: out.join(' '), emitted };
  };
  const axes = pos => emitAxes(pos).move;

  const { head } = machine;
  // Ensure torch is off and Z is retracted safely before any rapid X/rotary move.
  add(torchOff);
  if (Number.isFinite(machine.safeZ)) {
    add(comment('Safe machine-Z retract before first rapid move'));
    add(`G53 G0 Z${len(machine.safeZ)}`);
  } else {
    const initZ = len(head.clearance);
    last.Z = initZ;
    add(comment('Retract Z to safe clearance before first rapid move'));
    add(`G0 Z${initZ}`);
  }

  const top = profile.at(0).z;
  for (const step of steps) {
    const cut = cuts[step.op];
    // Without touch-off, heights are referred to the top of the tube.
    const base = head.touchOff ? 0 : step.level - top;
    const { from, to } = step;
    const height = len(base + to.h);
    switch (step.type) {
      case 'unwind': {
        add(comment('Unwind rotary axis at safe height'), step);
        const move = axes([[word, rotary(to.a)]]);
        if (move) add(`G0 ${move}`, step);
        break;
      }
      case 'travel': {
        const copy = cut.copies > 1 ? ` ${cut.copy + 1} of ${cut.copies}` : '';
        const where = cut.kind === 'end' ? `${cut.source} end, ` : '';
        add(comment(`Cut ${cut.order}: ${where}${TYPE_NAMES[cut.type]}${copy}`), step);
        const move = axes([['X', len(to.x)], [word, rotary(to.a)]]);
        if (move) add(`G0 ${move}`, step);
        break;
      }
      case 'probe': {
        const dist = step.probeDistance ?? head.probeDistance;
        add('G91', step);
        add(`${post.probe} Z${len(-dist)} F${rate(head.probeFeed)}`, step);
        add('G90', step);
        add(`G92 Z${len(-head.switchTravel)}`, step);
        break;
      }
      case 'lift':
        last.Z = height;
        add(`G0 Z${height}`, step);
        break;
      case 'pierce':
        add(torchOn, step);
        if (isStarfire) {
          if (sf.dwellMode !== 'internal' && process.pierceDelay > 0) {
            const pText = formatDwell('starfire', process.pierceDelay, machine.dwellUnits);
            add(sf.dwellMode === 'G04X' ? `G04 X${pText}` : `G04 P${pText}`, step);
          }
        } else if (post.dwell && process.pierceDelay > 0) {
          add(`G4 P${formatDwell(machine.controller, process.pierceDelay, machine.dwellUnits)}`, step);
        }
        break;
      case 'lower':
        last.Z = height;
        add(`G1 Z${height} F${rate(head.plungeFeed)}`, step);
        if (thcOn) add(thcOn, step);
        if (!isStarfire || sf.feedMode === 'G93') add('G93', step);
        break;
      case 'cut': {
        const { move, emitted } = emitAxes([
          ['X', len(to.x)],
          [word, rotary(to.a)],
          ...(head.followHeight ? [['Z', height]] : []),
        ]);
        if (move) {
          if (!isStarfire || sf.feedMode === 'G93') {
            add(`G1 ${move} F${fixed(process.feed / step.d, 3)}`, step);
          } else {
            const dxOut = emitted.has('X') ? (to.x - from.x) * scale : 0;
            const dRotOut = emitted.has(word)
              ? (machine.rotaryUnits === 'mm' ? (to.a - from.a) * RAD * profile.maxRadius * scale : (to.a - from.a))
              : 0;
            const dzOut = emitted.has('Z') ? (to.h - from.h) * scale : 0;
            const dProg = Math.hypot(dxOut, dRotOut, dzOut);
            let fProg = step.d > 1e-6 && dProg > 1e-6 ? (process.feed * dProg) / step.d : process.feed * scale;
            if (!emitted.has('X') && !emitted.has(word) && emitted.has('Z')) {
              fProg = Math.min(fProg, head.plungeFeed * scale);
            }
            const fText = fixed(Math.max(fProg, inch ? 0.01 : 0.1), inch ? 2 : 1);
            add(`G1 ${move} F${fText}`, step);
          }
        }
        break;
      }
      case 'retract':
        last.Z = height;
        if (thcOff) add(thcOff, step);
        add(torchOff, step);
        if (!isStarfire || sf.feedMode === 'G93') add('G94', step);
        add(`G0 Z${height}`, step);
        break;
      default:
        throw new Error(`Unknown step: ${step.type}`);
    }
  }
  // Do not emit G92.1 unconditionally so operator X/rotary G92 offsets are preserved.
  if (head.touchOff) {
    add(comment('Touch-off used G92 Z only; G92.1 omitted to preserve G54/X/rotary zeros'));
  }
  add(isStarfire && sf.endCode === 'M02' ? 'M02' : 'M30');

  if (isStarfire && sf.lineNumbers) {
    let n = 10;
    for (const line of lines) {
      if (!line.text.startsWith('(')) {
        line.text = `N${n} ${line.text}`;
        n += 10;
      }
    }
  }

  const program = { lines, extension: post.extension };
  const validation = validateBeforeEmit(plan, program, { strict });
  if (strict && !validation.ok) {
    throw new GcodeSafetyError(validation.errors);
  }
  return { ...program, validation };
}

export function emitSafeGcode(plan) {
  const { lines, extension, validation } = writeGcode(plan, { strict: true });
  return {
    lines,
    text: `${lines.map(l => l.text).join('\n')}\n`,
    extension,
    validation,
  };
}

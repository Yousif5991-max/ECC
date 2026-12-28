/**
 * Prints the program for a controller.
 *
 * Cutting moves use G93 inverse-time feed: F is feed / distance, so the torch
 * keeps the same speed over the metal whether X, the rotary or both are moving.
 * G93 needs an F word on every G1.
 */

const RAD = Math.PI / 180;

export const CONTROLLERS = {
  grbl: { name: 'GRBL 1.1', extension: 'nc', rotary: 'Y', probe: 'G38.2', on: 'M3 S1000', off: 'M5', dwell: true, setup: [] },
  grblhal: { name: 'grblHAL / FluidNC', extension: 'nc', rotary: 'A', probe: 'G38.2', on: 'M3 S1000', off: 'M5', dwell: true, setup: [] },
  linuxcnc: {
    name: 'LinuxCNC (QtPlasmaC)', extension: 'ngc', rotary: 'A', probe: 'G38.2', on: 'M3 $0 S1', off: 'M5 $0',
    dwell: false, setup: ['#<tube_cut>=1', 'G64 P0.05'],
  },
  mach: { name: 'Mach3 / Mach4', extension: 'tap', rotary: 'A', probe: 'G31', on: 'M3', off: 'M5', dwell: true, setup: ['G64'] },
};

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

/** What the operator should know before starting, at the top of the file. */
function notes(job, machine, process) {
  const word = machine.rotaryWord;
  const out = [
    `TubeCAM - ${job.name}`,
    `Tube ${sizeText(job.tube)} mm, part length ${job.tube.length} mm`,
    `X0 is the left tip of the part. ${word}0 is the top of the tube.`,
    machine.head.touchOff
      ? 'Z is set by touch-off at every pierce. Park the head clear of the tube.'
      : 'Set Z0 on the top of the tube before starting.',
  ];
  if (!CONTROLLERS[machine.controller].dwell) out.push(`Set PIERCE_DELAY to ${process.pierceDelay} s in the QtPlasmaC material.`);
  return out;
}

export function writeGcode({ job, machine, process, profile, cuts, steps }) {
  const post = CONTROLLERS[machine.controller];
  const { inch, fixed, len, rate, rotary } = formats(machine, profile);
  const word = machine.rotaryWord;

  const lines = [];
  const add = (text, step) => lines.push({
    text, op: step?.op ?? -1, t0: step?.t0 ?? 0, t1: step?.t1 ?? 0,
  });

  for (const text of notes(job, machine, process)) add(comment(text));
  for (const text of post.setup) add(text);
  add(`${inch ? 'G20' : 'G21'} G90 G94`);

  const last = {};
  const axes = pos => {
    const out = [];
    for (const [key, text] of pos) {
      if (last[key] !== text) out.push(`${key}${text}`);
      last[key] = text;
    }
    return out.join(' ');
  };

  const { head } = machine;
  const top = profile.at(0).z;
  for (const step of steps) {
    const cut = cuts[step.op];
    // Without touch-off, heights are referred to the top of the tube.
    const base = head.touchOff ? 0 : step.level - top;
    const { to } = step;
    const height = len(base + to.h);
    switch (step.type) {
      case 'travel': {
        const copy = cut.copies > 1 ? ` ${cut.copy + 1} of ${cut.copies}` : '';
        const where = cut.kind === 'end' ? `${cut.source} end, ` : '';
        add(comment(`Cut ${cut.order}: ${where}${TYPE_NAMES[cut.type]}${copy}`), step);
        const move = axes([['X', len(to.x)], [word, rotary(to.a)]]);
        if (move) add(`G0 ${move}`, step);
        break;
      }
      case 'probe':
        add('G91', step);
        add(`${post.probe} Z${len(-head.probeDistance)} F${rate(head.probeFeed)}`, step);
        add('G90', step);
        add(`G92 Z${len(-head.switchTravel)}`, step);
        break;
      case 'lift':
        last.Z = height;
        add(`G0 Z${height}`, step);
        break;
      case 'pierce':
        add(post.on, step);
        if (post.dwell && process.pierceDelay > 0) add(`G4 P${process.pierceDelay}`, step);
        break;
      case 'lower':
        last.Z = height;
        add(`G1 Z${height} F${rate(head.plungeFeed)}`, step);
        add('G93', step);
        break;
      case 'cut': {
        const move = axes([
          ['X', len(to.x)],
          [word, rotary(to.a)],
          ...(head.followHeight ? [['Z', height]] : []),
        ]);
        if (move) add(`G1 ${move} F${fixed(process.feed / step.d, 3)}`, step);
        break;
      }
      case 'retract':
        last.Z = height;
        add(post.off, step);
        add('G94', step);
        add(`G0 Z${height}`, step);
        break;
      default:
        throw new Error(`Unknown step: ${step.type}`);
    }
  }
  add('G92.1');
  add('M30');
  return { lines, extension: post.extension };
}

/**
 * Prints the program for a controller (Plasma or Fiber Laser).
 *
 * Cutting moves use G93 inverse-time feed: F is feed / distance, so the head
 * keeps the same speed over the metal whether X, the rotary or both are moving.
 * G93 needs an F word on every G1.
 */

const RAD = Math.PI / 180;
const MIN_G93_DIST = 1e-4;

export const CONTROLLERS = {
  cypcut: {
    name: "CypTube / FSCUT (TubesT, Bodor, Han's, Penta, DNE)", extension: 'nc', rotary: 'A', allowedRotaries: ['A', 'B', 'C', 'Y'],
    probe: 'G38.2', on: 'M3 S850', off: 'M5', followerOn: 'M100', followerOff: 'M101', dwell: true, setup: [],
  },
  siemens: {
    name: 'Siemens 840D (Trumpf, Bystronic, Tecoi, Cutlite Penta)', extension: 'mpf', rotary: 'A', allowedRotaries: ['A', 'B', 'C'],
    probe: 'G38.2', on: 'M3 S850', off: 'M5', followerOn: 'M100', followerOff: 'M101', dwell: true, setup: [],
  },
  fanuc: {
    name: 'Fanuc 31i / 0i (Mazak, Amada, Nukon, Soco, Ficep)', extension: 'nc', rotary: 'A', allowedRotaries: ['A', 'B', 'C'],
    probe: 'G31', on: 'M3 S850', off: 'M5', followerOn: 'M100', followerOff: 'M101', dwell: true, setup: [],
    header: ['%', 'O0001'], footer: ['%'],
  },
  beckhoff: {
    name: 'Beckhoff TwinCAT (BLM, Cy Laser, SLTL)', extension: 'nc', rotary: 'A', allowedRotaries: ['A', 'B', 'C', 'Y'],
    probe: 'G38.2', on: 'M3 S850', off: 'M5', followerOn: 'M100', followerOff: 'M101', dwell: true, setup: [],
  },
  grblhal: { name: 'grblHAL / FluidNC', extension: 'nc', rotary: 'A', allowedRotaries: ['A', 'B', 'C', 'Y'], probe: 'G38.2', on: 'M3 S1000', off: 'M5', dwell: true, setup: [] },
  grbl: { name: 'GRBL 1.1', extension: 'nc', rotary: 'Y', allowedRotaries: ['Y'], probe: 'G38.2', on: 'M3 S1000', off: 'M5', dwell: true, setup: [] },
  linuxcnc: {
    name: 'LinuxCNC (QtPlasmaC)', extension: 'ngc', rotary: 'A', allowedRotaries: ['A', 'B', 'C'], probe: 'G38.2', on: 'M3 $0 S1', off: 'M5 $0',
    dwell: false, setup: ['#<tube_cut>=1'],
  },
  mach: { name: 'Mach3 / Mach4', extension: 'tap', rotary: 'A', allowedRotaries: ['A', 'B', 'C', 'Y'], probe: 'G31', on: 'M3', off: 'M5', dwell: true, setup: [] },
};

const TYPE_NAMES = {
  straight: 'straight', miter: 'miter', saddle: 'saddle',
  hole: 'hole', slot: 'slot', rect: 'rectangle', polygon: 'polygon', branch: 'branch hole',
};

const FORBIDDEN_MCODES = new Set([0, 1, 2, 6, 30, 98, 99]);
const SAFE_MCODE_RE = /^M(\d+(?:\.\d+)?)(?:\s+(?:\$\d+|[SPQLEH]-?\d+(?:\.\d+)?))*$/i;

/**
 * Validates a custom torch/THC command string.
 * Only single-line M-codes with safe non-motion parameters are allowed (no G-codes,
 * no newlines/comments/injection, and torchOff cannot be a torch-on M3/M4 command).
 * Returns null if valid, or a plain-English error string if invalid.
 */
export function validateCustomCode(kind, value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') return `${kind} must be a G-code M-command string.`;
  if (/[\r\n();%*\0]/.test(value) || /[^\x20-\x7e]/.test(value)) {
    return `${kind} must be a single-line ASCII M-code with no newlines or comments.`;
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  const m = trimmed.match(SAFE_MCODE_RE);
  if (!m) {
    return `${kind} ("${trimmed}") must be a single M-code without G-codes or motion words.`;
  }
  const codeNum = Math.floor(Number(m[1]));
  if (FORBIDDEN_MCODES.has(codeNum)) {
    return `${kind} cannot use program-control code M${codeNum}.`;
  }
  if (kind === 'torchOff' && (codeNum === 3 || codeNum === 4)) {
    return `torchOff ("${trimmed}") cannot be a torch-on command (M3/M4).`;
  }
  if (kind === 'torchOn' && codeNum === 5) {
    return `torchOn ("${trimmed}") cannot be a torch-off command (M5).`;
  }
  return null;
}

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
    const safe = Number.isFinite(v) ? v : 0;
    const text = safe.toFixed(d);
    return Number(text) === 0 ? (0).toFixed(d) : text;
  };
  const len = v => fixed(v * scale, digits);
  return {
    inch, fixed, len,
    rate: v => fixed(v * scale, inch ? 1 : 0),
    rotary: a => (machine.rotaryUnits === 'mm' ? len(turn * a * RAD * profile.maxRadius) : fixed(turn * a, 3)),
  };
}

/** Format dwell P parameter according to controller conventions without scientific notation. */
function formatDwell(controller, delay, dwellUnits = 's') {
  if (!Number.isFinite(delay) || delay <= 0) return controller === 'mach' && dwellUnits !== 'ms' ? '0.0' : '0';
  if (controller === 'mach') {
    if (dwellUnits === 'ms') return String(Math.round(delay * 1000));
    const trimmed = delay.toFixed(4).replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1');
    return trimmed.includes('.') ? trimmed : `${trimmed}.0`;
  }
  const trimmed = delay.toFixed(4).replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1');
  return trimmed === '-0' ? '0' : trimmed;
}

/** Derive async M65 P<n> from M62 P<n> when thcOff is left blank so THC shuts off without motion stall. */
function resolveThcOff(thcOn, thcOff) {
  if (thcOff) return thcOff;
  const m = thcOn.match(/^M62\s+(P\d+)$/i);
  return m ? `M65 ${m[1].toUpperCase()}` : '';
}

/** What the operator should know before starting, at the top of the file. */
function notes(job, machine, process, cuts) {
  const word = machine.rotaryWord;
  const isLaser = machine.processKind === 'laser';
  const capacitive = isLaser && Boolean(machine.head.capacitiveFollow);
  const qtplasmacManaged = machine.controller === 'linuxcnc' && !isLaser && Boolean(machine.qtplasmacOhmic);
  const useTouchOff = Boolean(machine.head.touchOff) && !capacitive && !qtplasmacManaged;
  const powerPct = Number.isFinite(process.laserPower) ? Math.min(100, Math.max(1, process.laserPower)) : 85;
  const gas = process.assistGas || 'N2';

  const out = [
    `TubeCAM - ${job.name}`,
    `Tube ${sizeText(job.tube)} mm, part length ${job.tube.length} mm`,
    ...(isLaser ? [`Process: Fiber Laser (4-axis X/Y/Z head + ${word} rotary chuck) - Power ${powerPct}%, Assist gas ${gas}, Kerf ${process.kerf} mm`] : []),
    `X0 is the left tip of the part. ${word}0 is the top of the tube. Set work zeros in G54.`,
    capacitive
      ? 'Z standoff is managed by the capacitive height follower (mechanical G38.2 touch-off suppressed).'
      : qtplasmacManaged
        ? 'Touch-off, pierce height, and plunge are managed by LinuxCNC QtPlasmaC (manual G38.2/G92 suppressed).'
        : useTouchOff
          ? 'Z is set by touch-off at every pierce. Home Z and verify probe travel reaches the tube from safe Z.'
          : 'Set Z0 on the top of the tube before starting.',
  ];
  if (useTouchOff) {
    out.push('Touch-off sets a Z-only G92 offset (G92.1 is omitted to preserve X/rotary zeros); confirm with a dry run on your controller.');
  }
  if (Number.isFinite(machine.workpieceOffsetX) && machine.workpieceOffsetX > 0) {
    out.push(`Workpiece offset from chuck jaws: ${machine.workpieceOffsetX} mm.`);
  }
  const post = CONTROLLERS[machine.controller];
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

export function writeGcode({ job, machine, process, profile, cuts, steps }) {
  const post = CONTROLLERS[machine.controller] ?? CONTROLLERS.grblhal;
  const { inch, fixed, len, rate, rotary } = formats(machine, profile);
  const word = machine.rotaryWord;
  const isLaser = machine.processKind === 'laser';
  const capacitive = isLaser && Boolean(machine.head.capacitiveFollow);
  const qtplasmacManaged = machine.controller === 'linuxcnc' && !isLaser && Boolean(machine.qtplasmacOhmic);
  const useTouchOff = Boolean(machine.head.touchOff) && !capacitive && !qtplasmacManaged;

  const powerPct = Number.isFinite(process.laserPower) ? Math.min(100, Math.max(1, process.laserPower)) : 85;
  const sWord = Math.round(powerPct * 10);
  const defaultOn = isLaser
    ? (machine.controller === 'grbl' || machine.controller === 'grblhal' ? `M4 S${sWord}` : `M3 S${sWord}`)
    : post.on;

  const safeCode = (kind, raw, fallback) => (!validateCustomCode(kind, raw) && raw?.trim()) ? raw.trim() : fallback;
  const torchOn = safeCode('torchOn', machine.torchOn, defaultOn);
  const rawOff = safeCode('torchOff', machine.torchOff, post.off);
  const torchOff = rawOff === torchOn ? post.off : rawOff;
  const defaultFollowerOn = capacitive ? (post.followerOn || '') : '';
  const defaultFollowerOff = capacitive ? (post.followerOff || '') : '';
  const thcOn = safeCode('thcOn', machine.thcOn, defaultFollowerOn);
  const thcOff = resolveThcOff(thcOn, safeCode('thcOff', machine.thcOff, defaultFollowerOff));

  const safeFeed = Number.isFinite(process.feed) && process.feed > 0 ? process.feed : 1000;
  const safeProbeFeed = Number.isFinite(machine.head.probeFeed) && machine.head.probeFeed > 0 ? machine.head.probeFeed : 600;
  const safePlungeFeed = Number.isFinite(machine.head.plungeFeed) && machine.head.plungeFeed > 0 ? machine.head.plungeFeed : 1500;

  const lines = [];
  const add = (text, step) => lines.push({
    text, op: step?.op ?? -1, t0: step?.t0 ?? 0, t1: step?.t1 ?? 0,
  });

  for (const text of post.header ?? []) add(text);
  for (const text of notes(job, machine, process, cuts)) add(comment(text));
  for (const text of post.setup) add(text);
  // Emit units before path-blending tolerance so G64 P matches G20/G21.
  add(`${inch ? 'G20' : 'G21'} G90 G94`);
  add('G54');
  if (machine.controller === 'linuxcnc') add(inch ? 'G64 P0.002' : 'G64 P0.05');
  else if (machine.controller === 'mach' || machine.controller === 'siemens' || machine.controller === 'beckhoff') add('G64');
  if (isLaser) {
    add(comment(`Fiber Laser 4-axis (X/Y/Z head + ${word} chuck): S${sWord} (${powerPct}%) Assist gas: ${process.assistGas || 'N2'}`));
  }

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
  // Ensure beam/torch is off and Z is retracted safely before any rapid X/rotary move.
  add(torchOff);
  if (Number.isFinite(machine.safeZ)) {
    add(comment('Safe machine-Z retract before first rapid move'));
    add(`G53 G0 Z${len(machine.safeZ)}`);
  } else if (!useTouchOff) {
    const cornerSafe = head.clearance + Math.max(0, profile.maxRadius - top);
    const initZ = len(cornerSafe);
    last.Z = initZ;
    add(comment('Retract Z to safe clearance above max tube radius before first rapid move'));
    add(`G0 Z${initZ}`);
  } else {
    add(comment('Safe Z not set: confirm head is parked clear of tube before first rapid move'));
  }
  if (isLaser && word !== 'Y') {
    add(comment('4-axis centerline lock: center Y axis over tube'));
    add('G0 Y0');
  }

  for (const step of steps) {
    const cut = cuts[step.op];
    // Without touch-off, heights are referred to the top of the tube.
    const base = useTouchOff ? 0 : step.level - top;
    const { to } = step;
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
        if (!useTouchOff) break;
        const dist = step.probeDistance ?? head.probeDistance;
        add('G91', step);
        add(`${post.probe} Z${len(-dist)} F${rate(safeProbeFeed)}`, step);
        if (machine.controller === 'mach') {
          add(comment('Verify G31 probe tripped before firing; use G28.1 home-switch touch-off if Mach3 continues silently on miss'), step);
        }
        add('G90', step);
        add(`G92 Z${len(-head.switchTravel)}`, step);
        break;
      }
      case 'lift':
        if (qtplasmacManaged) break;
        last.Z = height;
        add(`G0 Z${height}`, step);
        break;
      case 'pierce':
        add(torchOn, step);
        if (post.dwell && process.pierceDelay > 0) {
          add(`G4 P${formatDwell(machine.controller, process.pierceDelay, machine.dwellUnits)}`, step);
        }
        break;
      case 'lower':
        if (!qtplasmacManaged) {
          last.Z = height;
          add(`G1 Z${height} F${rate(safePlungeFeed)}`, step);
        }
        if (thcOn) add(thcOn, step);
        add('G93', step);
        break;
      case 'cut': {
        const dist = Number.isFinite(step.d) ? step.d : 0;
        if (dist <= 0) break;
        const safeDist = Math.max(dist, MIN_G93_DIST);
        const move = axes([
          ['X', len(to.x)],
          [word, rotary(to.a)],
          ...(head.followHeight ? [['Z', height]] : []),
        ]);
        if (move) add(`G1 ${move} F${fixed(safeFeed / safeDist, 3)}`, step);
        break;
      }
      case 'retract':
        last.Z = height;
        if (thcOff) add(thcOff, step);
        add(torchOff, step);
        add('G94', step);
        if (!qtplasmacManaged) add(`G0 Z${height}`, step);
        break;
      default:
        throw new Error(`Unknown step: ${step.type}`);
    }
  }
  // Park Z in machine coordinates at program end when safeZ is configured; never emit G92.1 so X/rotary zeros stay intact.
  if (Number.isFinite(machine.safeZ)) {
    add(`G53 G0 Z${len(machine.safeZ)}`);
  }
  if (useTouchOff) {
    add(comment('Touch-off left a Z-only G92 offset active; G92.1 omitted to preserve G54/X/rotary zeros (dry-run to confirm on your controller)'));
  }
  add('M30');
  for (const text of post.footer ?? []) add(text);
  return { lines, extension: post.extension };
}

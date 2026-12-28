/**
 * Prints the Fiber Laser G-code program for the selected CNC controller.
 *
 * Cutting moves use G93 inverse-time feed: F is feed / distance, so the laser
 * keeps the same surface speed over the tube whether X, the rotary chuck, or
 * both are moving. G93 needs an F word on every G1.
 */

const RAD = Math.PI / 180;
const MIN_G93_DIST = 1e-4;
const MAX_FEED_WORD = 1e9;

export const CONTROLLERS = {
  cypcut: {
    name: "CypTube / FSCUT (TubesT, Bodor, Han's, Penta, DNE)", extension: 'nc', rotary: 'A', allowedRotaries: ['A', 'B', 'C', 'Y'],
    probe: 'G38.2', on: 'M3 S850', off: 'M5', followerOn: 'M100', followerOff: 'M101',
    dwell: true, dwellWord: 'P', units: ['G21', 'G20'], g64: null, setup: [],
  },
  siemens: {
    name: 'Siemens 840D (Trumpf, Bystronic, Tecoi, Cutlite Penta)', extension: 'mpf', rotary: 'A', allowedRotaries: ['A', 'B', 'C'],
    probe: 'MEAS=1 G1', on: 'M3 S850', off: 'M5', followerOn: 'M100', followerOff: 'M101',
    dwell: true, dwellWord: 'F', units: ['G710', 'G700'], g64: 'G64', semicolonComments: true, setup: [],
  },
  fanuc: {
    name: 'Fanuc 31i / 0i (Mazak, Amada, Nukon, Soco, Ficep)', extension: 'nc', rotary: 'A', allowedRotaries: ['A', 'B', 'C'],
    probe: 'G31', on: 'M3 S850', off: 'M5', followerOn: 'M100', followerOff: 'M101',
    dwell: true, dwellWord: 'X', units: ['G21', 'G20'], g64: null, setup: [],
    header: ['%', 'O0001'], footer: ['%'],
  },
  beckhoff: {
    name: 'Beckhoff TwinCAT (BLM, Cy Laser, SLTL)', extension: 'nc', rotary: 'A', allowedRotaries: ['A', 'B', 'C', 'Y'],
    probe: 'G100', on: 'M3 S850', off: 'M5', followerOn: 'M100', followerOff: 'M101',
    dwell: true, dwellWord: 'F', units: ['G710', 'G700'], g64: null, modalG53: true, setup: [],
  },
  grblhal: {
    name: 'grblHAL / FluidNC', extension: 'nc', rotary: 'A', allowedRotaries: ['A', 'B', 'C', 'Y'],
    probe: 'G38.2', on: 'M4 S850', off: 'M5', dwell: true, dwellWord: 'P', units: ['G21', 'G20'], g64: null, setup: [],
  },
  grbl: {
    name: 'GRBL 1.1', extension: 'nc', rotary: 'Y', allowedRotaries: ['Y'],
    probe: 'G38.2', on: 'M4 S850', off: 'M5', dwell: true, dwellWord: 'P', units: ['G21', 'G20'], g64: null, setup: [],
  },
  linuxcnc: {
    name: 'LinuxCNC', extension: 'ngc', rotary: 'A', allowedRotaries: ['A', 'B', 'C'],
    probe: 'G38.2', on: 'M3 S850', off: 'M5', dwell: true, dwellWord: 'P', units: ['G21', 'G20'], g64: 'linuxcnc', setup: [],
  },
  mach: {
    name: 'Mach3 / Mach4', extension: 'tap', rotary: 'A', allowedRotaries: ['A', 'B', 'C', 'Y'],
    probe: 'G31', on: 'M3 S850', off: 'M5', dwell: true, dwellWord: 'P', units: ['G21', 'G20'], g64: 'G64', setup: [],
  },
};

const TYPE_NAMES = {
  straight: 'straight', miter: 'miter', saddle: 'saddle',
  hole: 'hole', slot: 'slot', rect: 'rectangle', polygon: 'polygon', branch: 'branch hole',
};

const FORBIDDEN_MCODES = new Set([0, 1, 2, 6, 30, 98, 99]);
const SAFE_MCODE_RE = /^M(\d+(?:\.\d+)?)(?:\s+(?:\$\d+|[SPQLEH]-?\d+(?:\.\d+)?))*$/i;

/**
 * Validates a custom laser/follower M-code string.
 * Only single-line ASCII M-codes with safe non-motion parameters are allowed.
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
  if ((kind === 'torchOff' || kind === 'thcOff') && (codeNum === 3 || codeNum === 4)) {
    return `${kind} ("${trimmed}") cannot be a laser-on command (M3/M4).`;
  }
  if (kind === 'torchOn' && codeNum === 5) {
    return `torchOn ("${trimmed}") cannot be a laser-off command (M5).`;
  }
  if (kind === 'thcOn' && (codeNum === 3 || codeNum === 4 || codeNum === 5)) {
    return `thcOn ("${trimmed}") cannot use laser beam M-code M${codeNum}.`;
  }
  return null;
}

/** Format a controller-safe plain ASCII comment line. */
function makeComment(post) {
  return text => {
    const clean = text.replace(/[^\x20-\x7e]/g, '').replace(/[()]/g, '');
    return post.semicolonComments ? `; ${clean}` : `(${clean})`;
  };
}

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
  const rate = v => {
    const scaled = Number.isFinite(v) ? v * scale : 100 * scale;
    const minRate = inch ? 0.1 : 1;
    const clamped = Math.min(MAX_FEED_WORD, Math.max(minRate, scaled));
    return fixed(clamped, inch ? 1 : 0);
  };
  return {
    inch, fixed, len, rate,
    rotary: a => (machine.rotaryUnits === 'mm' ? len(turn * a * RAD * profile.maxRadius) : fixed(turn * a, 3)),
  };
}

/** Format dwell parameter according to controller dialect without scientific notation. */
function formatDwell(controller, post, delay, dwellUnits = 's') {
  const word = post.dwellWord || 'P';
  if (!Number.isFinite(delay) || delay <= 0) {
    return `G4 ${word}${controller === 'mach' && dwellUnits !== 'ms' ? '0.0' : '0'}`;
  }
  if (controller === 'mach') {
    if (dwellUnits === 'ms') return `G4 P${Math.max(1, Math.round(delay * 1000))}`;
    const trimmed = delay.toFixed(4).replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1');
    return `G4 P${trimmed.includes('.') ? trimmed : `${trimmed}.0`}`;
  }
  const trimmed = delay.toFixed(4).replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1');
  const val = trimmed === '-0' ? '0' : trimmed;
  return `G4 ${word}${val}`;
}

/** Derive async M65 P<n> from M62 P<n> when thcOff is left blank so follower shuts off without motion stall. */
function resolveFollowerOff(thcOn, thcOff) {
  if (thcOff) return thcOff;
  const m = thcOn.match(/^M62\s+(P\d+)$/i);
  return m ? `M65 ${m[1].toUpperCase()}` : '';
}

/** What the operator should know before starting, at the top of the file. */
function notes(job, machine, process, cuts) {
  const word = machine.rotaryWord;
  const capacitive = Boolean(machine.head.capacitiveFollow);
  const useTouchOff = Boolean(machine.head.touchOff) && !capacitive;
  const powerPct = Number.isFinite(process.laserPower) ? Math.min(100, Math.max(1, process.laserPower)) : 85;
  const kw = process.laserPowerKw ?? machine.laserPowerKw ?? 2;
  const gas = process.assistGas || 'N2';
  const pressure = Number.isFinite(process.gasPressureBar) ? `, ${process.gasPressureBar} bar` : '';
  const focus = Number.isFinite(process.focusMm) ? `, Focus ${process.focusMm >= 0 ? '+' : ''}${process.focusMm} mm` : '';

  const out = [
    `TubeCAM - ${job.name}`,
    `Tube ${sizeText(job.tube)} mm, part length ${job.tube.length} mm`,
    `Process: Fiber Laser ${kw} kW (5-axis X/Y/Z head + B bevel [B0] + ${word} rotary chuck) - Power ${powerPct}%, Assist gas ${gas}${pressure}${focus}, Kerf ${process.kerf} mm`,
    `X0 is the left tip of the part. ${word}0 is the top of the tube. Set work zeros in G54.`,
    capacitive
      ? 'Z standoff is managed by the capacitive height follower (mechanical touch-off suppressed).'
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
  const comment = makeComment(post);
  const { inch, fixed, len, rate, rotary } = formats(machine, profile);
  const word = machine.rotaryWord;
  const capacitive = Boolean(machine.head.capacitiveFollow);
  const useTouchOff = Boolean(machine.head.touchOff) && !capacitive;

  const powerPct = Number.isFinite(process.laserPower) ? Math.min(100, Math.max(1, process.laserPower)) : 85;
  const sWord = Math.round(powerPct * 10);
  const defaultOn = (machine.controller === 'grbl' || machine.controller === 'grblhal') ? `M4 S${sWord}` : `M3 S${sWord}`;

  const safeCode = (kind, raw, fallback) => (typeof raw === 'string' && !validateCustomCode(kind, raw) && raw.trim()) ? raw.trim() : fallback;
  const torchOn = safeCode('torchOn', machine.torchOn, defaultOn);
  const rawOff = safeCode('torchOff', machine.torchOff, post.off);
  const torchOff = rawOff === torchOn ? post.off : rawOff;
  const defaultFollowerOn = capacitive ? (post.followerOn || '') : '';
  const defaultFollowerOff = capacitive ? (post.followerOff || '') : '';
  const thcOn = safeCode('thcOn', machine.thcOn, defaultFollowerOn);
  const thcOff = resolveFollowerOff(thcOn, safeCode('thcOff', machine.thcOff, defaultFollowerOff));

  const safeFeed = Number.isFinite(process.feed) && process.feed > 0 ? Math.min(MAX_FEED_WORD, Math.max(1, process.feed)) : 1000;
  const safeProbeFeed = Number.isFinite(machine.head.probeFeed) && machine.head.probeFeed > 0 ? Math.min(MAX_FEED_WORD, machine.head.probeFeed) : 600;
  const safePlungeFeed = Number.isFinite(machine.head.plungeFeed) && machine.head.plungeFeed > 0 ? Math.min(MAX_FEED_WORD, machine.head.plungeFeed) : 1500;

  const lines = [];
  const add = (text, step) => lines.push({
    text, op: step?.op ?? -1, t0: step?.t0 ?? 0, t1: step?.t1 ?? 0,
  });

  for (const text of post.header ?? []) add(text);
  for (const text of notes(job, machine, process, cuts)) add(comment(text));
  for (const text of post.setup ?? []) add(text);

  // Units, absolute positioning, feed-per-minute, and work coordinate system
  const unitCode = (post.units || ['G21', 'G20'])[inch ? 1 : 0];
  add(`${unitCode} G90 G94`);
  add('G54');
  if (post.g64 === 'linuxcnc') add(inch ? 'G64 P0.002' : 'G64 P0.05');
  else if (post.g64) add(post.g64);
  const kw = process.laserPowerKw ?? machine.laserPowerKw ?? 2;
  const gas = process.assistGas || 'N2';
  const pressure = Number.isFinite(process.gasPressureBar) ? ` ${process.gasPressureBar}bar` : '';
  const focus = Number.isFinite(process.focusMm) ? ` Focus:${process.focusMm}mm` : '';
  add(comment(`Fiber Laser ${kw}kW (5-axis X/Y/Z+B0 + ${word} chuck): S${sWord} (${powerPct}%) Gas:${gas}${pressure}${focus}`));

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
  // Ensure laser is off and Z is retracted safely before any rapid X/Y/rotary move.
  add(torchOff);
  if (Number.isFinite(machine.safeZ)) {
    add(comment('Safe machine-Z retract before first rapid move'));
    add(`G53 G0 Z${len(machine.safeZ)}`);
    if (post.modalG53) add('G54');
  } else if (useTouchOff) {
    add(comment('No safe machine-Z configured: retract Z safely above tube before running'));
  } else {
    const initClearZ = head.clearance + (profile.maxRadius - top);
    add(comment('Safe clearance Z retract before first rapid move'));
    add(`G0 Z${len(initClearZ)}`);
    last.Z = len(initClearZ);
  }
  // Center the Y linear axis over the tube centerline before lateral/rotary rapids.
  if (word !== 'Y') {
    add(comment('Center Y axis over tube centerline'));
    add(`G0 Y${len(0)}`);
    last.Y = len(0);
  }

  let currentOp = -1;
  for (const step of steps) {
    if (step.op !== currentOp) {
      currentOp = step.op;
      const cut = cuts[currentOp];
      const place = cut.kind === 'end' ? `${cut.source} end` : `at ${len(cut.x)} ${machine.units}`;
      const copy = cut.copies > 1 ? ` (${cut.copy + 1} of ${cut.copies})` : '';
      add(comment(`Cut ${cut.order}: ${TYPE_NAMES[cut.type] ?? cut.type} ${place}${copy}`), step);
    }

    const { to } = step;
    const zVal = useTouchOff ? to.h : step.level + to.h - top;
    const height = len(zVal);

    switch (step.type) {
      case 'travel': {
        if (step.unwind) add(comment('Unwind rotary axis at safe height with laser off'), step);
        const move = axes([['X', len(to.x)], [word, rotary(to.a)]]);
        if (move) add(`G0 ${move}`, step);
        break;
      }
      case 'approach':
        last.Z = height;
        add(`G0 Z${height}`, step);
        break;
      case 'probe': {
        const probeDist = len(head.probeDistance);
        const probeF = rate(safeProbeFeed);
        add('G91', step);
        if (machine.controller === 'siemens') {
          add(`MEAS=1 G1 Z-${probeDist} F${probeF}`, step);
        } else {
          add(`${post.probe} Z-${probeDist} F${probeF}`, step);
        }
        if (machine.controller === 'mach') {
          add(comment('Verify probe contact (G31 does not alarm on miss; consider G28.1 home-switch touch-off)'), step);
        }
        add('G90', step);
        if (machine.controller !== 'siemens') {
          add(`G92 Z${len(-head.switchTravel)}`, step);
        }
        break;
      }
      case 'lift':
        last.Z = height;
        add(`G0 Z${height}`, step);
        break;
      case 'pierce':
        add(torchOn, step);
        if (post.dwell && process.pierceDelay > 0) {
          add(formatDwell(machine.controller, post, process.pierceDelay, machine.dwellUnits), step);
        }
        break;
      case 'lower':
        last.Z = height;
        add(`G1 Z${height} F${rate(safePlungeFeed)}`, step);
        if (thcOn) add(thcOn, step);
        add('G93', step);
        break;
      case 'cut': {
        const dist = Number.isFinite(step.d) ? step.d : 0;
        if (dist <= 0) break;
        const safeDist = Math.max(dist, MIN_G93_DIST);
        const invFeed = Math.min(MAX_FEED_WORD, Math.max(0.001, safeFeed / safeDist));
        const move = axes([
          ['X', len(to.x)],
          [word, rotary(to.a)],
          ...(head.followHeight ? [['Z', height]] : []),
        ]);
        if (move) add(`G1 ${move} F${fixed(invFeed, 3)}`, step);
        break;
      }
      case 'retract':
        last.Z = height;
        if (thcOff) add(thcOff, step);
        add(torchOff, step);
        add('G94', step);
        add(`G0 Z${height}`, step);
        break;
      default:
        throw new Error(`Unknown step: ${step.type}`);
    }
  }
  // Park Z in machine coordinates at program end when safeZ is configured; never emit G92.1 so X/rotary zeros stay intact.
  if (Number.isFinite(machine.safeZ)) {
    add(`G53 G0 Z${len(machine.safeZ)}`);
    if (post.modalG53) add('G54');
  }
  if (useTouchOff) {
    add(comment('Touch-off left a Z-only G92 offset active; G92.1 omitted to preserve G54/X/rotary zeros (dry-run to confirm on your controller)'));
  }
  add('M30');
  for (const text of post.footer ?? []) add(text);
  return { lines, extension: post.extension };
}

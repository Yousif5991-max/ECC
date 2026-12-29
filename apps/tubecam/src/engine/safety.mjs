/**
 * Deterministic pre-output safety validation and dry-run interpreter.
 *
 * All bounds, feed, kerf, pierce/cut pairing, and dry-run checks are computed
 * deterministically in code prior to emitting G-code.
 */

import {
  CONTROLLERS,
  STARFIRE_DWELL_MODES,
  STARFIRE_END_CODES,
  STARFIRE_FEED_MODES,
  STARFIRE_MODELS,
} from './defaults.mjs';
import { processLimit } from './limits.mjs';

const RAD = Math.PI / 180;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f-\uffff]/;
const FORBIDDEN_MCODE_CHAR_RE = /[;()]/;
const SAFE_MCODE_RE = /^M(?!0?2\b|30\b)\d+(?:\s+(?:\$\d+|[PQRS]-?\d+(?:\.\d+)?))*$/i;
const NON_ASCII_RE = /[^\x20-\x7e]/;
const NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

export class GcodeSafetyError extends Error {
  constructor(errors, message) {
    const list = Array.isArray(errors) ? errors : [];
    const summary = message || list.map(e => e.text).filter(Boolean).join('; ') || 'G-code safety validation failed.';
    super(summary);
    this.name = 'GcodeSafetyError';
    this.errors = list;
  }
}

const err = (code, source, text) => ({ code, level: 'error', source, text });
const warn = (code, source, text) => ({ code, level: 'warn', source, text });

function lineText(raw) {
  return typeof raw === 'string' ? raw : raw?.text ?? '';
}

function stripGcodeLine(raw) {
  return lineText(raw).replace(/\([^)]*\)/g, '').replace(/^\s*N\d+\s+/i, '').trim();
}

export function resolveTorchCodes(machine) {
  const errors = [];
  const rawFields = [
    ['torchOn', machine?.torchOn],
    ['torchOff', machine?.torchOff],
    ['thcOn', machine?.thcOn],
    ['thcOff', machine?.thcOff],
  ];
  for (const [field, value] of rawFields) {
    if (value !== undefined && value !== null && typeof value !== 'string') {
      errors.push(err('invalid-torch-code', 'machine', `Machine ${field} must be a string.`));
      continue;
    }
    if (typeof value === 'string') {
      if (CONTROL_CHAR_RE.test(value)) {
        errors.push(err('control-char-in-mcode', 'machine', `Machine ${field} contains invalid control or non-ASCII characters.`));
        continue;
      }
      if (FORBIDDEN_MCODE_CHAR_RE.test(value)) {
        errors.push(err('invalid-mcode-syntax', 'machine', `Machine ${field} contains forbidden characters (";" or parentheses).`));
        continue;
      }
      if ((field === 'torchOn' || field === 'torchOff') && value.length > 0 && !value.trim()) {
        errors.push(err(`empty-${field}`, 'machine', `Custom ${field} command cannot be whitespace.`));
        continue;
      }
      const trimmed = value.trim();
      if (trimmed && !SAFE_MCODE_RE.test(trimmed)) {
        errors.push(err('invalid-mcode-syntax', 'machine', `Custom ${field} ("${trimmed}") must be a single safe M-code (no G-codes, axis words, comments, or M02/M30).`));
      }
    }
  }

  const post = machine?.controller && Object.hasOwn(CONTROLLERS, machine.controller) ? CONTROLLERS[machine.controller] : null;
  const torchOn = (typeof machine?.torchOn === 'string' && machine.torchOn.trim()) || post?.on || '';
  const torchOff = (typeof machine?.torchOff === 'string' && machine.torchOff.trim()) || post?.off || '';
  const thcOn = (typeof machine?.thcOn === 'string' ? machine.thcOn.trim() : '');
  const thcOff = (typeof machine?.thcOff === 'string' ? machine.thcOff.trim() : '');

  if (!torchOn) errors.push(err('empty-torch-on', 'machine', 'Torch-on command is empty.'));
  if (!torchOff) errors.push(err('empty-torch-off', 'machine', 'Torch-off command is empty.'));
  if (Boolean(thcOn) !== Boolean(thcOff)) {
    errors.push(err('asymmetric-thc-code', 'machine', 'Both THC-on and THC-off commands must be configured together.'));
  }

  const activeCodes = [
    ['torchOn', torchOn],
    ['torchOff', torchOff],
    ['thcOn', thcOn],
    ['thcOff', thcOff],
  ].filter(([, val]) => Boolean(val));
  for (let i = 0; i < activeCodes.length; i++) {
    for (let j = i + 1; j < activeCodes.length; j++) {
      const [nameA, valA] = activeCodes[i];
      const [nameB, valB] = activeCodes[j];
      if (valA.toUpperCase() === valB.toUpperCase()) {
        const code = (nameA === 'torchOn' && nameB === 'torchOff')
          ? 'duplicate-torch-code'
          : (nameA === 'thcOn' && nameB === 'thcOff')
            ? 'duplicate-thc-code'
            : 'duplicate-mcode';
        errors.push(err(code, 'machine', `M-code conflict: ${nameA} and ${nameB} cannot both be "${valA}".`));
      }
    }
  }

  return { torchOn, torchOff, thcOn, thcOff, errors };
}

export function validateMachineBounds(plan) {
  const errors = [];
  const warnings = [];
  const machine = plan?.machine;
  const tube = plan?.job?.tube;
  if (!plan || !machine || !tube) {
    errors.push(err('missing-plan', 'machine', 'Plan, machine, and tube configuration are required.'));
    return { ok: false, errors, warnings };
  }

  const post = machine.controller && Object.hasOwn(CONTROLLERS, machine.controller) ? CONTROLLERS[machine.controller] : null;
  if (!post) {
    errors.push(err('invalid-controller', 'machine', `Unknown controller: ${machine.controller}`));
  } else if (!post.allowedRotaries.includes(machine.rotaryWord)) {
    errors.push(err('invalid-rotary-word', 'machine', `Controller ${post.name} does not support rotary axis ${machine.rotaryWord}.`));
  }

  if (machine.controller === 'starfire' && machine.starfire) {
    const sf = machine.starfire;
    if (sf.model !== undefined && !STARFIRE_MODELS.includes(sf.model)) {
      errors.push(err('invalid-starfire-config', 'machine', `Unsupported Starfire model "${sf.model}".`));
    }
    if (sf.feedMode !== undefined && !STARFIRE_FEED_MODES.includes(sf.feedMode)) {
      errors.push(err('invalid-starfire-config', 'machine', `Invalid Starfire feedMode "${sf.feedMode}".`));
    }
    if (sf.dwellMode !== undefined && !STARFIRE_DWELL_MODES.includes(sf.dwellMode)) {
      errors.push(err('invalid-starfire-config', 'machine', `Invalid Starfire dwellMode "${sf.dwellMode}".`));
    }
    if (sf.endCode !== undefined && !STARFIRE_END_CODES.includes(sf.endCode)) {
      errors.push(err('invalid-starfire-config', 'machine', `Invalid Starfire endCode "${sf.endCode}".`));
    }
    if (sf.lineNumbers !== undefined && typeof sf.lineNumbers !== 'boolean') {
      errors.push(err('invalid-starfire-config', 'machine', 'Starfire lineNumbers must be a boolean.'));
    }
    if (sf.kerfCancel !== undefined && typeof sf.kerfCancel !== 'boolean') {
      errors.push(err('invalid-starfire-config', 'machine', 'Starfire kerfCancel must be a boolean.'));
    }
  }

  const posMachine = ['travelX', 'rapidX', 'rapidA', 'rapidZ'];
  for (const key of posMachine) {
    if (!Number.isFinite(machine[key]) || machine[key] <= 0) {
      errors.push(err('invalid-machine-param', 'machine', `Machine ${key} must be a positive finite number.`));
    }
  }
  if (machine.safeZ !== null && machine.safeZ !== undefined && !Number.isFinite(machine.safeZ)) {
    errors.push(err('invalid-safe-z', 'machine', 'Machine safeZ must be null or a finite number.'));
  }

  for (const key of ['leadIn', 'overcut']) {
    if (!Number.isFinite(machine[key]) || machine[key] < 0) {
      errors.push(err('invalid-machine-param', 'machine', `Machine ${key} must be a finite non-negative number.`));
    }
  }
  for (const key of ['leadOut', 'chuckKeepOut', 'rotaryLimit']) {
    const val = machine[key] ?? 0;
    if (!Number.isFinite(val) || val < 0) {
      errors.push(err('invalid-machine-param', 'machine', `Machine ${key} must be a finite non-negative number.`));
    }
  }

  const head = machine.head;
  if (!head || typeof head !== 'object') {
    errors.push(err('invalid-head-param', 'head', 'Machine head configuration is missing.'));
  } else {
    for (const key of ['probeFeed', 'plungeFeed', 'probeDistance']) {
      if (!Number.isFinite(head[key]) || head[key] <= 0) {
        errors.push(err('invalid-head-param', 'head', `Head ${key} must be a positive finite number.`));
      }
    }
    if (!Number.isFinite(head.switchTravel) || head.switchTravel < 0) {
      errors.push(err('invalid-head-param', 'head', 'Head switchTravel must be a finite non-negative number.'));
    }
    for (const key of ['pierceHeight', 'cutHeight', 'clearance']) {
      if (!Number.isFinite(head[key])) {
        errors.push(err('invalid-head-heights', 'head', `Head ${key} must be a finite number.`));
      }
    }
    if (Number.isFinite(head.pierceHeight) && Number.isFinite(head.cutHeight) && head.pierceHeight < head.cutHeight) {
      errors.push(err('invalid-head-heights', 'head', `Pierce height (${head.pierceHeight}) must be at least cut height (${head.cutHeight}).`));
    }
    if (Number.isFinite(head.clearance) && Number.isFinite(head.pierceHeight) && head.clearance <= head.pierceHeight) {
      errors.push(err('invalid-head-heights', 'head', `Clearance (${head.clearance}) must be greater than pierce height (${head.pierceHeight}).`));
    }
  }

  if (!Number.isFinite(tube.length) || tube.length <= 0) {
    errors.push(err('invalid-tube', 'tube', 'Tube length must be a positive finite number.'));
  }
  if (Number.isFinite(tube.length) && Number.isFinite(machine.leadIn) && Number.isFinite(machine.travelX)) {
    const reach = tube.length + 2 * machine.leadIn;
    if (reach > machine.travelX) {
      errors.push(err('x-travel-exceeded', 'tube', `Part reach (${reach} mm) exceeds machine travelX (${machine.travelX} mm).`));
    }
  }

  if (plan.ends?.left?.depth && plan.ends?.right?.depth) {
    if (plan.ends.left.depth.max + plan.ends.right.depth.max > tube.length) {
      errors.push(err('end-cuts-overlap', 'tube', 'Left and right end cuts overlap along the tube.'));
    }
  }

  const cuts = plan.cuts ?? [];
  const steps = plan.steps ?? [];
  const process = plan.process ?? { kerf: 0 };
  const leadIn = Number.isFinite(machine.leadIn) ? machine.leadIn : 0;
  const leadOut = Number.isFinite(machine.leadOut) ? machine.leadOut : 0;
  const kerf = Number.isFinite(process.kerf) ? process.kerf : 0;
  const scrapAllowance = leadIn + leadOut + kerf + 0.1;
  const keepOut = machine.chuckKeepOut ?? 0;
  const chuckLeft = machine.chuck !== 'right';
  const rotaryLimit = machine.rotaryLimit ?? 0;

  let xMin = Infinity;
  let xMax = -Infinity;

  for (const cut of cuts) {
    if (cut.error) continue;
    const pts = cut.positions ?? [];
    const pathPts = cut.path ?? [];
    for (const p of pts) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.a)) {
        errors.push(err('non-finite-toolpath', cut.source, 'Toolpath contains non-finite coordinates.'));
        continue;
      }
      if (p.x < xMin) xMin = p.x;
      if (p.x > xMax) xMax = p.x;
      if (rotaryLimit > 0 && Math.abs(p.a) > rotaryLimit + 1e-6) {
        errors.push(err('rotary-limit-exceeded', 'machine', `Rotary travel reaches ${Math.round(Math.abs(p.a))} deg, exceeding ${rotaryLimit} deg limit.`));
      }
    }

    const boundPts = [...pts, ...pathPts];
    if (cut.kind === 'opening') {
      if (boundPts.some(p => p.x < -1e-6 || p.x > tube.length + 1e-6)) {
        errors.push(err('opening-out-of-bounds', cut.source, 'Opening cut extends outside the tube length [0, length].'));
      }
    } else if (cut.kind === 'end') {
      if (cut.source === 'left') {
        if (boundPts.some(p => p.x < -scrapAllowance || p.x > tube.length + 1e-6)) {
          errors.push(err('end-out-of-bounds', cut.source, 'Left end cut exceeds scrap/tube X bounds.'));
        }
      } else if (cut.source === 'right') {
        if (boundPts.some(p => p.x < -1e-6 || p.x > tube.length + scrapAllowance)) {
          errors.push(err('end-out-of-bounds', cut.source, 'Right end cut exceeds scrap/tube X bounds.'));
        }
      }
    }

    if (keepOut > 0) {
      const checkPts = [...pts, ...(cut.path ?? cut.contour ?? [])];
      const hits = chuckLeft
        ? checkPts.some(p => p.x < keepOut - 1e-6)
        : checkPts.some(p => p.x > tube.length - keepOut + 1e-6);
      if (hits) {
        errors.push(err('chuck-keepout-violation', cut.source, `Cut enters the ${keepOut} mm chuck keep-out zone.`));
      }
    }
  }

  for (const step of steps) {
    for (const pt of [step.from, step.to]) {
      if (!pt) continue;
      if (Number.isFinite(pt.x)) {
        if (pt.x < xMin) xMin = pt.x;
        if (pt.x > xMax) xMax = pt.x;
      }
      if (rotaryLimit > 0 && Number.isFinite(pt.a) && Math.abs(pt.a) > rotaryLimit + 1e-6) {
        errors.push(err('rotary-limit-exceeded', 'machine', `Program step rotary angle exceeds ${rotaryLimit} deg limit.`));
      }
    }
  }

  if (xMin <= xMax && Number.isFinite(machine.travelX) && xMax - xMin > machine.travelX + 1e-6) {
    errors.push(err('x-travel-exceeded', 'tube', `Cut path X span (${(xMax - xMin).toFixed(1)} mm) exceeds machine travelX (${machine.travelX} mm).`));
  }

  return { ok: errors.length === 0, errors, warnings };
}

export function validateFeedAndKerf(plan, { strict = false } = {}) {
  const errors = [];
  const warnings = [];
  const process = plan?.process;
  if (!process) {
    errors.push(err('missing-process', 'tube', 'Cutting process parameters are missing.'));
    return { ok: false, errors, warnings };
  }

  const [feedMin, feedMax] = processLimit('feed');
  if (!Number.isFinite(process.feed) || process.feed < feedMin || process.feed > feedMax) {
    errors.push(err('invalid-feed', 'tube', `Cut feed (${process.feed} mm/min) is outside allowed range (${feedMin}-${feedMax} mm/min).`));
  }

  const [kerfMin, kerfMax] = processLimit('kerf');
  if (!Number.isFinite(process.kerf) || process.kerf < kerfMin || process.kerf > kerfMax) {
    errors.push(err('invalid-kerf', 'tube', `Kerf width (${process.kerf} mm) is outside allowed range (${kerfMin}-${kerfMax} mm).`));
  }

  const [delayMin, delayMax] = processLimit('pierceDelay');
  if (!Number.isFinite(process.pierceDelay) || process.pierceDelay < delayMin || process.pierceDelay > delayMax) {
    errors.push(err('invalid-pierce-delay', 'tube', `Pierce delay (${process.pierceDelay} s) is outside allowed range (${delayMin}-${delayMax} s).`));
  }

  const cuts = plan?.cuts ?? [];
  let validCuts = 0;
  for (const cut of cuts) {
    if (cut.error) {
      errors.push(err(cut.error, cut.source, `Cut failed geometry/kerf check: ${cut.error}.`));
    } else {
      validCuts++;
    }
  }

  if (strict && validCuts === 0) {
    errors.push(err('no-cuts', 'tube', 'There are no valid cuts to emit.'));
  }

  return { ok: errors.length === 0, errors, warnings };
}

export function validatePierceCutPairing(lines, machine, _process) {
  const errors = [];
  const warnings = [];
  const { torchOn, torchOff, thcOn, thcOff, errors: codeErrors } = resolveTorchCodes(machine);
  errors.push(...codeErrors);
  if (codeErrors.length > 0) {
    return { ok: false, errors, warnings };
  }

  const torchOnUpper = torchOn.toUpperCase();
  const torchOffUpper = torchOff.toUpperCase();
  const thcOnUpper = thcOn.toUpperCase();
  const thcOffUpper = thcOff.toUpperCase();

  const trackThc = Boolean(thcOn && thcOff);
  let seenInitialTorchOff = false;
  let seenRapidXY = false;
  let torchActive = false;
  let thcActive = false;
  let onCount = 0;
  let cutOffCount = 0;
  let ended = false;

  for (let i = 0; i < (lines?.length ?? 0); i++) {
    const cmd = stripGcodeLine(lines[i]);
    if (!cmd) continue;

    if (ended) {
      errors.push(err('command-after-end', 'machine', `Line ${i + 1}: command "${cmd}" emitted after program end.`));
      continue;
    }

    const upper = cmd.toUpperCase();
    if (upper === torchOnUpper) {
      if (torchActive) {
        errors.push(err('nested-torch-on', 'machine', `Line ${i + 1}: nested torch-on ("${torchOn}") while torch is already active.`));
      } else {
        torchActive = true;
        onCount++;
      }
      continue;
    }

    if (upper === torchOffUpper) {
      if (trackThc && thcActive) {
        errors.push(err('thc-active-at-torch-off', 'machine', `Line ${i + 1}: THC ("${thcOn}") was not turned off before "${torchOff}".`));
      }
      if (torchActive) {
        torchActive = false;
        cutOffCount++;
      } else if (!seenRapidXY) {
        seenInitialTorchOff = true;
      }
      continue;
    }

    if (thcOnUpper && upper === thcOnUpper) {
      if (!torchActive) {
        errors.push(err('thc-without-torch', 'machine', `Line ${i + 1}: THC-on ("${thcOn}") emitted while torch is off.`));
      }
      if (trackThc) thcActive = true;
      continue;
    }

    if (thcOffUpper && upper === thcOffUpper) {
      if (trackThc) thcActive = false;
      continue;
    }

    const tokens = upper.split(/\s+/);
    const hasWord = re => tokens.some(t => re.test(t));

    if (tokens.includes('M30') || tokens.includes('M02') || tokens.includes('M2')) {
      ended = true;
      if (tokens.length > 1) {
        errors.push(err('mixed-end-line', 'machine', `Line ${i + 1}: program end ("${cmd}") cannot be combined with other commands on the same line.`));
      }
      if (torchActive) {
        errors.push(err('unclosed-torch-on', 'machine', `Line ${i + 1}: program ended while torch is still active.`));
      }
      if (trackThc && thcActive) {
        errors.push(err('unclosed-thc-on', 'machine', `Line ${i + 1}: program ended while THC is still active.`));
      }
    }

    if (hasWord(/^G0?0$/)) {
      if (torchActive) {
        errors.push(err('rapid-while-torch-on', 'machine', `Line ${i + 1}: rapid move ("${cmd}") emitted while torch is active.`));
      }
      const movesXYRot = tokens.some(t => /^[XYABC]/.test(t));
      if (movesXYRot && !hasWord(/^G53$/)) {
        if (!seenInitialTorchOff) {
          errors.push(err('missing-initial-torch-off', 'machine', `Line ${i + 1}: initial torch-off ("${torchOff}") must precede first XY/rotary rapid.`));
        }
        seenRapidXY = true;
      }
    }

    if (hasWord(/^G91$/)) {
      if (torchActive) {
        errors.push(err('probe-while-torch-on', 'machine', `Line ${i + 1}: incremental G91 probe emitted while torch is active.`));
      }
    }

    if (hasWord(/^(G38\.2|G31)$/)) {
      if (torchActive) {
        errors.push(err('probe-while-torch-on', 'machine', `Line ${i + 1}: probe command emitted while torch is active.`));
      }
    }

    if (hasWord(/^G0?1$/)) {
      const movesXYRot = tokens.some(t => /^[XYABC]/.test(t));
      if (movesXYRot && !torchActive) {
        errors.push(err('cut-while-torch-off', 'machine', `Line ${i + 1}: cutting G1 XY/rotary move emitted while torch is off.`));
      }
    }
  }

  if (!ended) {
    if (torchActive) errors.push(err('unclosed-torch-on', 'machine', 'Torch-on command has no matching torch-off before end of program.'));
    if (trackThc && thcActive) errors.push(err('unclosed-thc-on', 'machine', 'THC-on command has no matching THC-off before end of program.'));
  }
  if (onCount !== cutOffCount) {
    errors.push(err('pierce-cut-mismatch', 'machine', `Pierce/cut M-code mismatch (${onCount} torch-on vs ${cutOffCount} cut torch-off).`));
  }

  return { ok: errors.length === 0, errors, warnings };
}

function parseAxisWords(tokens, rotaryWord) {
  const words = {};
  for (const tok of tokens) {
    if (/^[GM]\d/.test(tok) || tok.startsWith('$') || tok.startsWith('#')) continue;
    const letter = tok[0];
    if (!/[XYZABCFPS]/.test(letter)) continue;
    const rawNum = tok.slice(1);
    if (!NUMBER_RE.test(rawNum)) {
      return { error: `Malformed parameter token "${tok}".` };
    }
    const val = Number(rawNum);
    if (!Number.isFinite(val)) {
      return { error: `Non-finite parameter value in "${tok}".` };
    }
    if (letter === 'X' || letter === 'Z' || letter === 'F' || letter === 'P' || letter === rotaryWord) {
      words[letter] = val;
    } else if (letter === 'Y' || letter === 'A' || letter === 'B' || letter === 'C') {
      words[letter] = val;
    }
  }
  return { words };
}

export function dryRunProgram(plan, program) {
  const errors = [];
  const warnings = [];
  const lines = program?.lines ?? [];
  const machine = plan?.machine;
  const profile = plan?.profile;
  const tube = plan?.job?.tube;

  if (!machine || !profile || !tube) {
    errors.push(err('missing-plan', 'machine', 'Plan context is incomplete for dry-run validation.'));
    return {
      ok: false, errors, warnings,
      stats: { lines: lines.length, pierces: 0, xMin: 0, xMax: 0, aMin: 0, aMax: 0, zMin: 0, zMax: 0 },
    };
  }

  const { torchOn, torchOff, thcOn, thcOff, errors: codeErrors } = resolveTorchCodes(machine);
  errors.push(...codeErrors);

  const rotaryWord = machine.rotaryWord || 'A';
  const rotaryUnitsMm = machine.rotaryUnits === 'mm';
  const turn = machine.rotaryReverse ? -1 : 1;
  const isStarfire = machine.controller === 'starfire';
  const requireG40 = isStarfire && machine.starfire?.kerfCancel !== false;
  const [feedMin, feedMax] = processLimit('feed');
  const minR = profile.kind === 'round' ? profile.radius : Math.min(profile.width, profile.height) / 2;
  const maxR = profile.maxRadius;
  const keepOut = machine.chuckKeepOut ?? 0;
  const chuckLeft = machine.chuck !== 'right';
  const rotaryLimit = machine.rotaryLimit ?? 0;

  let units = null; // 'mm' | 'in'
  let absolute = null; // true | false
  let kerfCancelled = false;
  let feedMode = 'G94';
  let probeState = 'idle'; // 'idle' | 'g91' | 'probed'
  let torchActive = false;
  let ended = false;
  let pierces = 0;

  // Positions stored in output units for exact line-to-line delta checks.
  let posX = 0;
  let posRot = 0;
  let posZ = 0;

  let xMin = Infinity;
  let xMax = -Infinity;
  let aMin = Infinity;
  let aMax = -Infinity;
  let zMin = Infinity;
  let zMax = -Infinity;
  let cutXMin = Infinity;
  let cutXMax = -Infinity;

  const trackX = xMm => {
    if (xMm < xMin) xMin = xMm;
    if (xMm > xMax) xMax = xMm;
  };
  const trackA = aDeg => {
    if (aDeg < aMin) aMin = aDeg;
    if (aDeg > aMax) aMax = aDeg;
  };
  const trackZ = zMm => {
    if (zMm < zMin) zMin = zMm;
    if (zMm > zMax) zMax = zMm;
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lineText(lines[i]);
    if (NON_ASCII_RE.test(raw)) {
      errors.push(err('non-ascii', 'machine', `Line ${i + 1}: contains non-ASCII character.`));
      continue;
    }

    const cmd = stripGcodeLine(raw);
    if (!cmd) continue;

    if (/\b(NaN|Infinity)\b/i.test(cmd)) {
      errors.push(err('non-finite-number', 'machine', `Line ${i + 1}: contains NaN or Infinity.`));
      continue;
    }

    if (ended) {
      errors.push(err('command-after-end', 'machine', `Line ${i + 1}: command "${cmd}" emitted after program end.`));
      continue;
    }

    if (cmd.startsWith('#')) continue;

    if (torchOn && cmd === torchOn) {
      if (torchActive) errors.push(err('nested-torch-on', 'machine', `Line ${i + 1}: torch-on while already active.`));
      else {
        torchActive = true;
        pierces++;
      }
      continue;
    }
    if (torchOff && cmd === torchOff) {
      torchActive = false;
      continue;
    }
    if (thcOn && cmd === thcOn) {
      if (!torchActive) errors.push(err('thc-without-torch', 'machine', `Line ${i + 1}: THC-on while torch is off.`));
      continue;
    }
    if (thcOff && cmd === thcOff) continue;

    const tokens = cmd.toUpperCase().split(/\s+/);
    const parsed = parseAxisWords(tokens, rotaryWord);
    if (parsed.error) {
      errors.push(err('malformed-number', 'machine', `Line ${i + 1}: ${parsed.error}`));
      continue;
    }
    const words = parsed.words;

    let isG53 = false;
    let motionCode = null;
    let isProbe = false;
    let isG92 = false;
    let isDwell = false;
    let hasEnd = false;

    for (const tok of tokens) {
      if (tok === 'G20') {
        if (units === 'mm') {
          posX /= 25.4;
          if (rotaryUnitsMm) posRot /= 25.4;
          posZ /= 25.4;
        }
        units = 'in';
      } else if (tok === 'G21') {
        if (units === 'in') {
          posX *= 25.4;
          if (rotaryUnitsMm) posRot *= 25.4;
          posZ *= 25.4;
        }
        units = 'mm';
      } else if (tok === 'G90') {
        absolute = true;
        probeState = 'idle';
      } else if (tok === 'G91') {
        if (!machine.head?.touchOff) {
          errors.push(err('unexpected-g91', 'head', `Line ${i + 1}: G91 incremental mode emitted with touchOff disabled.`));
        }
        if (torchActive) {
          errors.push(err('g91-while-torch-on', 'machine', `Line ${i + 1}: G91 emitted while torch is active.`));
        }
        absolute = false;
        probeState = 'g91';
      } else if (tok === 'G40') {
        kerfCancelled = true;
      } else if (tok === 'G93') {
        feedMode = 'G93';
      } else if (tok === 'G94') {
        feedMode = 'G94';
      } else if (tok === 'G53') {
        isG53 = true;
      } else if (tok === 'G0' || tok === 'G00') {
        motionCode = 'G0';
      } else if (tok === 'G1' || tok === 'G01') {
        motionCode = 'G1';
      } else if (tok === 'G38.2' || tok === 'G31') {
        isProbe = true;
      } else if (tok === 'G92') {
        isDwell = false;
        isG92 = true;
      } else if (tok === 'G4' || tok === 'G04') {
        isDwell = true;
      } else if (tok === 'M30' || tok === 'M02' || tok === 'M2') {
        hasEnd = true;
        ended = true;
      }
    }

    if (hasEnd && tokens.length > 1) {
      errors.push(err('mixed-end-line', 'machine', `Line ${i + 1}: program end ("${cmd}") cannot be combined with other commands on the same line.`));
    }

    if ((isG92 || isDwell || isProbe) && motionCode) {
      errors.push(err('mixed-command-line', 'machine', `Line ${i + 1}: cannot combine ${isG92 ? 'G92' : isDwell ? 'dwell' : 'probe'} with ${motionCode} motion on the same line.`));
    }

    if (isDwell) {
      const dwellVal = words.P ?? words.X;
      if (dwellVal === undefined || dwellVal < 0) {
        errors.push(err('invalid-dwell', 'machine', `Line ${i + 1}: dwell command has invalid delay.`));
      }
      if (!motionCode && !hasEnd) continue;
    }

    if (isG92) {
      if (words.Z !== undefined && units !== null) {
        posZ = words.Z;
        trackZ(posZ * (units === 'in' ? 25.4 : 1));
      }
      if (!motionCode && !hasEnd) continue;
    }

    if (isProbe) {
      if (units === null || absolute === null) {
        errors.push(err('missing-modal-setup', 'machine', `Line ${i + 1}: probe before G20/G21 and G90/G91 setup.`));
        if (!motionCode && !hasEnd) continue;
      } else {
        if (probeState !== 'g91') {
          errors.push(err('probe-requires-g91', 'head', `Line ${i + 1}: probe move must occur inside G91 touch-off sequence.`));
        }
        if (words.Z === undefined || words.F === undefined || words.F <= 0) {
          errors.push(err('invalid-probe', 'head', `Line ${i + 1}: probe command requires valid Z distance and positive F feed.`));
        }
        probeState = 'probed';
        if (!motionCode && !hasEnd) continue;
      }
    }

    const hasMotionAxes = words.X !== undefined || words.Z !== undefined || words[rotaryWord] !== undefined
      || words.Y !== undefined || words.A !== undefined || words.B !== undefined || words.C !== undefined;

    if (motionCode || (!isG53 && hasMotionAxes && !tokens.some(t => /^G54$|^G64$/.test(t)))) {
      if (units === null) {
        errors.push(err('missing-units', 'machine', `Line ${i + 1}: axis motion before G20/G21 units command.`));
        continue;
      }
      if (absolute === null) {
        errors.push(err('missing-absolute', 'machine', `Line ${i + 1}: axis motion before G90/G91 positioning mode.`));
        continue;
      }
      if (requireG40 && !kerfCancelled) {
        errors.push(err('missing-kerf-cancel', 'machine', `Line ${i + 1}: Starfire axis motion before G40 kerf-compensation cancel.`));
      }
      if (!absolute) {
        errors.push(err('g91-left-active', 'machine', `Line ${i + 1}: G91 incremental mode left active during ${motionCode || 'motion'}.`));
      }

      if (isG53) {
        if (motionCode !== 'G0') {
          errors.push(err('invalid-g53', 'machine', `Line ${i + 1}: G53 move must be a G0 rapid.`));
        }
        continue;
      }

      const scale = units === 'in' ? 1 / 25.4 : 1;
      const toMm = 1 / scale;
      const nextX = words.X !== undefined ? words.X : posX;
      const nextRot = words[rotaryWord] !== undefined ? words[rotaryWord] : posRot;
      const nextZ = words.Z !== undefined ? words.Z : posZ;

      const dxOut = nextX - posX;
      const dRotOut = nextRot - posRot;
      const dzOut = nextZ - posZ;

      if (words.X !== undefined) trackX(nextX * toMm);
      if (words[rotaryWord] !== undefined) {
        const deg = rotaryUnitsMm ? (nextRot * toMm) / (RAD * maxR) : nextRot;
        trackA(deg);
      }
      if (words.Z !== undefined) trackZ(nextZ * toMm);

      if (motionCode === 'G0') {
        if (torchActive) {
          errors.push(err('rapid-while-torch-on', 'machine', `Line ${i + 1}: rapid G0 move emitted while torch is active.`));
        }
      } else if (motionCode === 'G1') {
        const f = words.F;
        if (f === undefined || !Number.isFinite(f) || f <= 0) {
          errors.push(err('invalid-move-feed', 'tube', `Line ${i + 1}: G1 move missing positive F feed word.`));
        } else if (dxOut === 0 && dRotOut === 0) {
          // Z-only plunge/height adjustment move
          if (f < 50 * scale * 0.95 || f > 30000 * scale) {
            errors.push(err('invalid-plunge-feed', 'head', `Line ${i + 1}: Z plunge feed F${f} is outside valid bounds.`));
          }
        } else if (dxOut !== 0 || dRotOut !== 0) {
          if (!torchActive) {
            errors.push(err('cut-while-torch-off', 'machine', `Line ${i + 1}: G1 XY/rotary cut emitted while torch is off.`));
          }
          const prevXMm = posX * toMm;
          const nextXMm = nextX * toMm;
          cutXMin = Math.min(cutXMin, prevXMm, nextXMm);
          cutXMax = Math.max(cutXMax, prevXMm, nextXMm);

          const dxMm = Math.abs(dxOut) * toMm;
          let rotMinMm = 0;
          let rotMaxMm = 0;
          let rotExactMm = 0;

          if (dRotOut !== 0) {
            if (rotaryUnitsMm) {
              const distMm = Math.abs(dRotOut) * toMm;
              const dPhi = distMm / maxR;
              rotMinMm = profile.kind === 'round' ? distMm : dPhi * minR;
              rotMaxMm = distMm;
              if (profile.kind !== 'round' && profile.sAt) {
                const phi0 = (turn * posRot * toMm) / maxR;
                const phi1 = (turn * nextRot * toMm) / maxR;
                rotExactMm = Math.abs(profile.sAt(phi1) - profile.sAt(phi0));
              } else {
                rotExactMm = distMm;
              }
            } else {
              const dPhi = Math.abs(dRotOut) * RAD;
              rotMinMm = dPhi * minR;
              rotMaxMm = dPhi * maxR;
              if (profile.sAt) {
                rotExactMm = Math.abs(profile.sAt(turn * nextRot * RAD) - profile.sAt(turn * posRot * RAD));
              } else {
                rotExactMm = rotMaxMm;
              }
            }
          }

          const dSurfMin = Math.hypot(dxMm, Math.min(rotMinMm, rotExactMm));
          const dSurfMax = Math.hypot(dxMm, Math.max(rotMaxMm, rotExactMm));
          const loAllowed = feedMin * 0.95;
          const hiAllowed = feedMax * 1.05;

          if (feedMode === 'G93') {
            if (dSurfMax > 0.5) {
              const speedLo = f * dSurfMin;
              const speedHi = f * dSurfMax;
              if (speedHi < loAllowed || speedLo > hiAllowed) {
                errors.push(err('dry-run-feed-out-of-range', 'tube', `Line ${i + 1}: G93 inverse-time feed F${f} yields out-of-range surface speed.`));
              }
            }
          } else {
            const dProg = Math.hypot(dxOut, dRotOut, dzOut);
            if (dProg > 1e-6 && dSurfMax > 0.05) {
              const speedLo = (f * dSurfMin) / dProg;
              const speedHi = (f * dSurfMax) / dProg;
              if (speedHi < loAllowed || speedLo > hiAllowed) {
                errors.push(err('dry-run-feed-out-of-range', 'tube', `Line ${i + 1}: G94 feed F${f} yields surface speed outside [${feedMin}, ${feedMax}] mm/min.`));
              }
            }
          }
        }
      }

      posX = nextX;
      posRot = nextRot;
      posZ = nextZ;
    }
  }

  if (!ended) {
    errors.push(err('missing-program-end', 'machine', 'Program does not end with M30 or M02.'));
  }
  if (probeState === 'g91') {
    errors.push(err('incomplete-probe', 'head', 'G91 touch-off probe sequence did not restore G90.'));
  }
  if (xMin <= xMax && Number.isFinite(machine.travelX) && xMax - xMin > machine.travelX + 1e-6) {
    errors.push(err('dry-run-x-travel-exceeded', 'tube', `Simulated X travel (${(xMax - xMin).toFixed(1)} mm) exceeds travelX (${machine.travelX} mm).`));
  }
  if (rotaryLimit > 0 && aMin <= aMax && Math.max(Math.abs(aMin), Math.abs(aMax)) > rotaryLimit + 1e-6) {
    errors.push(err('dry-run-rotary-limit-exceeded', 'machine', `Simulated rotary travel exceeds ${rotaryLimit} deg limit.`));
  }
  if (keepOut > 0 && cutXMin <= cutXMax) {
    if (chuckLeft && cutXMin < keepOut - 1e-6) {
      errors.push(err('dry-run-chuck-keepout', 'machine', `Simulated cut enters left chuck keep-out zone (< ${keepOut} mm).`));
    } else if (!chuckLeft && cutXMax > tube.length - keepOut + 1e-6) {
      errors.push(err('dry-run-chuck-keepout', 'machine', `Simulated cut enters right chuck keep-out zone (> ${tube.length - keepOut} mm).`));
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: {
      lines: lines.length,
      pierces,
      xMin: Number.isFinite(xMin) ? xMin : 0,
      xMax: Number.isFinite(xMax) ? xMax : 0,
      aMin: Number.isFinite(aMin) ? aMin : 0,
      aMax: Number.isFinite(aMax) ? aMax : 0,
      zMin: Number.isFinite(zMin) ? zMin : 0,
      zMax: Number.isFinite(zMax) ? zMax : 0,
    },
  };
}

export function validateBeforeEmit(plan, program, { strict = false } = {}) {
  const rawErrors = [];
  const rawWarnings = [];

  for (const c of plan?.checks ?? []) {
    if (c.level === 'error') rawErrors.push(err('plan-check', c.source, c.text));
    else if (c.level === 'warn') rawWarnings.push(warn('plan-check', c.source, c.text));
  }

  const bounds = validateMachineBounds(plan);
  rawErrors.push(...bounds.errors);
  rawWarnings.push(...bounds.warnings);

  const feedKerf = validateFeedAndKerf(plan, { strict });
  rawErrors.push(...feedKerf.errors);
  rawWarnings.push(...feedKerf.warnings);

  const pairing = validatePierceCutPairing(program?.lines ?? [], plan?.machine, plan?.process);
  rawErrors.push(...pairing.errors);
  rawWarnings.push(...pairing.warnings);

  const dryRun = dryRunProgram(plan, program);
  rawErrors.push(...dryRun.errors);
  rawWarnings.push(...dryRun.warnings);

  const dedupe = list => {
    const out = [];
    const seen = new Set();
    for (const item of list) {
      const key = `${item.source}|${item.text}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(item);
      }
    }
    return out;
  };

  const errors = dedupe(rawErrors);
  const warnings = dedupe(rawWarnings);

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    dryRun,
  };
}

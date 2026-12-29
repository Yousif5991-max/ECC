import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createPlan, emitSafeGcode, programFor } from '../src/engine/plan.mjs';
import { CONTROLLERS, writeGcode } from '../src/engine/gcode.mjs';
import { defaultJob, defaultMachine, newEnd, newOpening } from '../src/engine/defaults.mjs';
import {
  GcodeSafetyError,
  dryRunProgram,
  validateBeforeEmit,
  validateFeedAndKerf,
  validateMachineBounds,
  validatePierceCutPairing,
} from '../src/engine/safety.mjs';

const RAD = Math.PI / 180;
const near = (a, b, tol, what = '') => assert.ok(Math.abs(a - b) <= tol, `${what} expected ${b}, got ${a}`);

const starfireMachine = (patch = {}) => ({
  ...defaultMachine(),
  controller: 'starfire',
  rotaryWord: 'A',
  ...patch,
  starfire: {
    ...defaultMachine().starfire,
    ...(patch.starfire ?? {}),
  },
  head: {
    ...defaultMachine().head,
    ...(patch.head ?? {}),
  },
});

const jobWith = changes => ({
  ...defaultJob(),
  left: newEnd(),
  right: newEnd(),
  openings: [],
  ...changes,
});

function parseCutMoves(lines, word = 'A') {
  const pos = { X: 0, [word]: 0, Z: 0 };
  const moves = [];
  let torchOn = false;
  let feedMode = 'G94';
  let units = 'mm';
  for (const raw of lines) {
    const text = (typeof raw === 'string' ? raw : raw.text).replace(/\([^)]*\)/g, '').replace(/^\s*N\d+\s+/i, '').trim();
    if (!text) continue;
    if (/\bG20\b/.test(text)) units = 'in';
    if (/\bG21\b/.test(text)) units = 'mm';
    if (/\bG93\b/.test(text)) feedMode = 'G93';
    if (/\bG94\b/.test(text)) feedMode = 'G94';
    if (text === 'M07') { torchOn = true; continue; }
    if (text === 'M08') { torchOn = false; continue; }
    if (/^G[01]\b/.test(text) && !/\bG53\b/.test(text)) {
      const from = { ...pos };
      for (const [, k, v] of text.matchAll(/([XYZABC])(-?[\d.]+)/g)) pos[k] = Number(v);
      const fMatch = text.match(/F([\d.]+)/);
      if (/^G1\b/.test(text) && torchOn && (pos.X !== from.X || pos[word] !== from[word])) {
        moves.push({
          text,
          units,
          feedMode,
          f: fMatch ? Number(fMatch[1]) : null,
          dx: pos.X - from.X,
          dRot: pos[word] - from[word],
          dz: pos.Z - from.Z,
        });
      }
    }
  }
  return moves;
}

// ---------- Positive tests (R1) ----------

test('Starfire controller metadata and defaults are registered cleanly', () => {
  assert.equal(CONTROLLERS.starfire.extension, 'cnc');
  assert.equal(CONTROLLERS.starfire.on, 'M07');
  assert.equal(CONTROLLERS.starfire.off, 'M08');
  assert.equal(CONTROLLERS.starfire.probe, 'G38.2');
  assert.deepEqual(CONTROLLERS.starfire.allowedRotaries, ['A', 'Y', 'B', 'C']);

  const m = defaultMachine();
  assert.deepEqual(m.starfire, {
    model: 'SF-2100C',
    feedMode: 'G94',
    dwellMode: 'G04P',
    lineNumbers: false,
    endCode: 'M30',
    kerfCancel: true,
  });
});

test('Starfire G94 emits valid EIA G-code across 10mm and 60.3mm round, square, and rect tubes in mm and inches', () => {
  const cases = [
    {
      label: '10mm round (mm)',
      job: {
        name: 'Small 10mm pin',
        tube: { shape: 'round', od: 10, width: 10, height: 10, corner: 1, wall: 1.5, length: 120, material: 'mild' },
        left: { ...newEnd('miter'), angle: 30 },
        right: newEnd('straight'),
        openings: [{ ...newOpening('hole', 60), size: 4 }],
        process: { kerf: 0.8 },
      },
      machine: starfireMachine({ leadIn: 3, overcut: 2 }),
    },
    {
      label: '60.3mm round with saddle, miter, hole, slot (mm)',
      job: defaultJob(),
      machine: starfireMachine(),
    },
    {
      label: '60.3mm round (inches)',
      job: defaultJob(),
      machine: starfireMachine({ units: 'in' }),
    },
    {
      label: '40x40 square tube (mm)',
      job: jobWith({
        tube: { shape: 'square', od: 40, width: 40, height: 40, corner: 4, wall: 3, length: 240, material: 'mild' },
        left: { ...newEnd('miter'), angle: 45 },
        openings: [{ ...newOpening('slot', 120), length: 30, width: 12 }],
      }),
      machine: starfireMachine(),
    },
    {
      label: '60x40 rectangular tube (mm)',
      job: jobWith({
        tube: { shape: 'rect', od: 60, width: 60, height: 40, corner: 6, wall: 3, length: 280, material: 'mild' },
        openings: [{ ...newOpening('hole', 140), size: 16 }],
      }),
      machine: starfireMachine(),
    },
  ];

  for (const { label, job, machine } of cases) {
    const plan = createPlan(job, machine);
    const out = emitSafeGcode(plan);
    assert.equal(out.extension, 'cnc', label);
    assert.equal(out.validation.ok, true, `${label}: ${out.validation.errors.map(e => e.text).join('; ')}`);

    const texts = out.lines.map(l => l.text);
    const expectedUnits = machine.units === 'in' ? 'G20' : 'G21';
    assert.ok(texts.includes(`${expectedUnits} G90 G40 G94`), `${label} modal setup`);
    assert.ok(texts.includes('G54'), `${label} G54`);
    assert.ok(!texts.includes('G92.1'), `${label} omits G92.1`);
    assert.ok(texts.includes('M07'), `${label} M07 pierce`);
    assert.ok(texts.includes('M08'), `${label} M08 cut-off`);
    assert.ok(texts.some(l => l.startsWith('G04 P')), `${label} G04 P dwell`);
    assert.ok(!texts.includes('G93'), `${label} stays in G94`);
    assert.equal(texts[texts.length - 1], 'M30', `${label} M30 end`);
    for (const line of texts) assert.match(line, /^[\x20-\x7e]+$/, `${label} ASCII only`);

    // Verify constant physical surface speed on round tubes in G94
    if (job.tube.shape === 'round') {
      const moves = parseCutMoves(out.lines, machine.rotaryWord);
      assert.ok(moves.length > 10, `${label} has cut moves`);
      const scale = machine.units === 'in' ? 1 / 25.4 : 1;
      for (const m of moves) {
        const dProg = Math.hypot(m.dx, m.dRot, m.dz);
        const dSurf = Math.hypot(m.dx / scale, m.dRot * RAD * plan.profile.radius);
        if (dSurf > 0.5 && dProg > 1e-4) {
          const impliedSpeed = (m.f * dSurf) / dProg;
          near(impliedSpeed, plan.process.feed, plan.process.feed * 0.03, `${label} surface speed`);
        }
      }
    }
  }
});

test('Starfire supports all configurable parameters (model, G93, G04X, internal dwell, M02, lineNumbers, kerfCancel, Y/mm rotary)', () => {
  const planG93 = createPlan(defaultJob(), starfireMachine({
    rotaryWord: 'Y',
    rotaryUnits: 'mm',
    rotaryReverse: true,
    safeZ: -5,
    starfire: {
      model: 'SF-2200S',
      feedMode: 'G93',
      dwellMode: 'G04X',
      lineNumbers: true,
      endCode: 'M02',
      kerfCancel: false,
    },
  }));
  const out = emitSafeGcode(planG93);
  assert.equal(out.validation.ok, true);
  const texts = out.lines.map(l => l.text);

  // Numbered executable lines, unnumbered comments
  const execLines = texts.filter(t => !t.startsWith('('));
  assert.ok(execLines[0].startsWith('N10 '), 'first executable line starts with N10');
  assert.ok(execLines[1].startsWith('N20 '), 'second executable line starts with N20');
  assert.ok(texts.some(t => t.startsWith('(') && !/^N\d+/.test(t)), 'comments are unnumbered');

  // kerfCancel: false omits G40; G93, G04 X, G53 safeZ, Y rotary, and M02 end emitted
  assert.ok(execLines.some(t => t.endsWith('G21 G90 G94')), 'G40 omitted when kerfCancel=false');
  assert.ok(execLines.some(t => t.endsWith('G53 G0 Z-5.000')), 'G53 safeZ emitted');
  assert.ok(execLines.some(t => /G04 X/.test(t)), 'G04 X dwell emitted');
  assert.ok(execLines.some(t => /\bG93\b/.test(t)), 'G93 emitted');
  assert.ok(execLines.some(t => /G1 .*Y-?\d/.test(t)), 'Y rotary word emitted');
  assert.ok(execLines[execLines.length - 1].endsWith('M02'), 'M02 end code emitted');

  // Internal dwell mode omits G04 and documents internal timer
  const planInternal = createPlan(defaultJob(), starfireMachine({
    head: { ...defaultMachine().head, touchOff: false },
    starfire: { model: 'SF-2300S', dwellMode: 'internal' },
  }));
  const internalOut = emitSafeGcode(planInternal);
  assert.ok(!internalOut.lines.some(l => /\bG0?4\b/.test(l.text)), 'internal dwell omits G04');
  assert.ok(internalOut.lines.some(l => /internal M07 pierce timer/i.test(l.text)));
});

test('Existing controllers remain valid under emitSafeGcode', () => {
  for (const [controller, rotaryWord] of [['grbl', 'Y'], ['grblhal', 'A'], ['linuxcnc', 'A'], ['mach', 'A']]) {
    const plan = createPlan(defaultJob(), { ...defaultMachine(), controller, rotaryWord });
    const out = emitSafeGcode(plan);
    assert.equal(out.extension, CONTROLLERS[controller].extension);
    assert.equal(out.validation.ok, true, controller);
  }
});

// ---------- Negative tests (R2) ----------

test('Negative: out-of-bounds geometry is rejected before G-code emission', () => {
  // Exceeds travelX
  const tooLong = createPlan(defaultJob(), starfireMachine({ travelX: 250 }));
  assert.throws(() => emitSafeGcode(tooLong), GcodeSafetyError);
  assert.equal(writeGcode(tooLong).validation.ok, false);

  // Chuck keep-out (left and right)
  const leftChuck = createPlan(
    jobWith({ left: newEnd('none'), right: newEnd('none'), openings: [{ ...newOpening('hole', 30), size: 14 }] }),
    starfireMachine({ chuck: 'left', chuckKeepOut: 60 }),
  );
  assert.throws(() => emitSafeGcode(leftChuck), GcodeSafetyError);

  const rightChuck = createPlan(
    jobWith({ left: newEnd('none'), right: newEnd('none'), openings: [{ ...newOpening('hole', 310), size: 14 }] }),
    starfireMachine({ chuck: 'right', chuckKeepOut: 60 }),
  );
  assert.throws(() => emitSafeGcode(rightChuck), GcodeSafetyError);

  // Rotary limit exceeded
  const rotOver = createPlan(defaultJob(), starfireMachine({ rotaryLimit: 360, unwindRotary: false }));
  assert.throws(() => emitSafeGcode(rotOver), GcodeSafetyError);

  // Head height ordering violations
  const badHeights = createPlan(defaultJob(), starfireMachine({
    head: { ...defaultMachine().head, pierceHeight: 1.0, cutHeight: 2.0, clearance: 1.0 },
  }));
  assert.throws(() => emitSafeGcode(badHeights), GcodeSafetyError);

  // Opening outside tube bounds
  const oobOpening = createPlan(
    jobWith({ left: newEnd('none'), right: newEnd('none'), openings: [{ ...newOpening('hole', 3), size: 14 }] }),
    starfireMachine(),
  );
  assert.throws(() => emitSafeGcode(oobOpening), GcodeSafetyError);

  // Standalone validateMachineBounds catches corrupted cut positions directly
  const goodPlan = createPlan(defaultJob(), starfireMachine());
  const corrupted = {
    ...goodPlan,
    cuts: goodPlan.cuts.map((c, i) => (i === 0 ? { ...c, positions: [{ x: 9999, a: 0, r: 30, d: 0 }] } : c)),
  };
  assert.equal(validateMachineBounds(corrupted).ok, false);
});

test('Negative: invalid feed, kerf, pierceDelay, kerf-collapse, and Starfire config are rejected', () => {
  const badFeeds = [50, 25000, NaN];
  for (const feed of badFeeds) {
    const plan = createPlan(jobWith({ process: { feed } }), starfireMachine());
    assert.ok(plan.checks.some(c => c.level === 'error' && /Cut feed/.test(c.text)), `check feed=${feed}`);
    assert.throws(() => emitSafeGcode(plan), GcodeSafetyError);
  }

  for (const kerf of [0.1, 7.5, NaN]) {
    const plan = createPlan(jobWith({ process: { kerf } }), starfireMachine());
    assert.ok(plan.checks.some(c => c.level === 'error' && /Kerf width/.test(c.text)), `check kerf=${kerf}`);
    assert.throws(() => emitSafeGcode(plan), GcodeSafetyError);
  }

  for (const pierceDelay of [-0.5, 12]) {
    const plan = createPlan(jobWith({ process: { pierceDelay } }), starfireMachine());
    assert.ok(plan.checks.some(c => c.level === 'error' && /Pierce delay/.test(c.text)));
    assert.throws(() => emitSafeGcode(plan), GcodeSafetyError);
  }

  // Smaller than kerf / kerf collapse
  const tinyHole = createPlan(
    jobWith({ openings: [{ ...newOpening('hole', 120), size: 2 }], process: { kerf: 2 } }),
    starfireMachine(),
  );
  assert.equal(validateFeedAndKerf(tinyHole).ok, false);
  assert.throws(() => emitSafeGcode(tinyHole), GcodeSafetyError);

  // Invalid Starfire config
  const badConfig = createPlan(defaultJob(), starfireMachine({
    starfire: { model: 'SF-9999', feedMode: 'G95', dwellMode: 'G04Z', endCode: 'M99', lineNumbers: 'yes', kerfCancel: 1 },
  }));
  assert.ok(badConfig.checks.filter(c => c.level === 'error').length >= 6);
  assert.throws(() => emitSafeGcode(badConfig), GcodeSafetyError);

  // Empty job (0 pierces): preview allowed in non-strict mode, blocked on strict emitSafeGcode
  const emptyPlan = createPlan(
    jobWith({ left: newEnd('none'), right: newEnd('none'), openings: [] }),
    starfireMachine(),
  );
  assert.equal(programFor(emptyPlan).validation.ok, true);
  assert.throws(() => emitSafeGcode(emptyPlan), GcodeSafetyError);
});

test('Negative: unpaired pierce/cut M-codes and malformed torch/THC codes are rejected', () => {
  const m = starfireMachine();
  const base = ['G21 G90 G40 G94', 'G54', 'M08', 'G0 Z15.000', 'G0 X10.000 A0.000'];

  // Missing M08 before M30
  assert.equal(validatePierceCutPairing([...base, 'M07', 'G1 X20.000 F1000.0', 'M30'], m).ok, false);

  // Nested double M07
  assert.equal(validatePierceCutPairing([...base, 'M07', 'M07', 'G1 X20.000 F1000.0', 'M08', 'M30'], m).ok, false);

  // G0 rapid while torch active
  assert.equal(validatePierceCutPairing([...base, 'M07', 'G0 X20.000 A0.000', 'M08', 'M30'], m).ok, false);

  // G1 XY cut while torch off
  assert.equal(validatePierceCutPairing([...base, 'G1 X20.000 F1000.0', 'M30'], m).ok, false);

  // Missing initial M08 before first rapid XY
  assert.equal(validatePierceCutPairing(['G21 G90 G40 G94', 'G54', 'G0 X10.000 A0.000', 'M07', 'G1 X20.000 F1000.0', 'M08', 'M30'], m).ok, false);

  // Unclosed THC across M08
  const thcMachine = starfireMachine({ thcOn: 'M62 P0', thcOff: 'M63 P0' });
  assert.equal(validatePierceCutPairing([...base, 'M07', 'M62 P0', 'G1 X20.000 F1000.0', 'M08', 'M30'], thcMachine).ok, false);

  // Duplicate torchOn === torchOff or control characters
  assert.equal(validatePierceCutPairing([...base, 'M30'], starfireMachine({ torchOn: 'M07', torchOff: 'M07' })).ok, false);
  assert.equal(validatePierceCutPairing([...base, 'M30'], starfireMachine({ torchOn: 'M07\nM08' })).ok, false);
  assert.equal(validatePierceCutPairing([...base, 'M30'], starfireMachine({ torchOn: '   ' })).ok, false);

  // Exact trimmed matching: M070 must not satisfy M07
  assert.equal(validatePierceCutPairing([...base, 'M070', 'G1 X20.000 F1000.0', 'M08', 'M30'], m).ok, false);
});

test('Negative: dryRunProgram rejects NaN, non-ASCII, missing F/modal/G40, G91 leak, out-of-range feed, and post-M30 motion', () => {
  const plan = createPlan(defaultJob(), starfireMachine());
  const valid = emitSafeGcode(plan);
  const lines = valid.lines.map(l => l.text);

  const runLines = mutated => dryRunProgram(plan, { lines: mutated, extension: 'cnc' });

  // Non-ASCII character
  assert.equal(runLines([...lines.slice(0, -1), '(bad \u00b0 char)', 'M30']).ok, false);

  // NaN coordinate
  assert.equal(runLines(lines.map(l => (l.startsWith('G0 X') ? 'G0 XNaN A0.000' : l))).ok, false);

  // Missing F word on G1 cut
  assert.equal(runLines(lines.map(l => (/^G1 .*X/.test(l) ? l.replace(/\s+F[\d.]+/, '') : l))).ok, false);

  // Out-of-range G94 feed (tampered F1.0)
  assert.equal(runLines(lines.map(l => (/^G1 .*X/.test(l) ? l.replace(/F[\d.]+/, 'F1.0') : l))).ok, false);

  // G91 left active into cut/lift
  assert.equal(runLines(lines.map(l => (l === 'G90' ? '(removed G90)' : l))).ok, false);

  // Missing G40 for Starfire with kerfCancel=true
  assert.equal(runLines(lines.map(l => (l === 'G21 G90 G40 G94' ? 'G21 G90 G94' : l))).ok, false);

  // Missing G20/G21 before motion
  assert.equal(runLines(lines.map(l => (l === 'G21 G90 G40 G94' ? 'G90 G40 G94' : l))).ok, false);

  // Motion after M30
  assert.equal(runLines([...lines, 'G0 X0.000']).ok, false);

  // Missing M30/M02 end
  assert.equal(runLines(lines.slice(0, -1)).ok, false);
});

test('Negative: prototype-name controller and asymmetric THC or M-code conflicts are rejected cleanly', () => {
  for (const protoKey of ['toString', 'constructor', '__proto__']) {
    const plan = createPlan(defaultJob(), starfireMachine({ controller: protoKey }));
    assert.ok(plan.checks.some(c => c.level === 'error' && /Unknown controller/i.test(c.text)));
    assert.equal(writeGcode(plan).validation.ok, false);
    assert.throws(() => emitSafeGcode(plan), GcodeSafetyError);
  }

  const asym = createPlan(defaultJob(), starfireMachine({ thcOn: 'M62 P0', thcOff: '' }));
  assert.throws(() => emitSafeGcode(asym), GcodeSafetyError);

  const crossCollide = createPlan(defaultJob(), starfireMachine({ thcOn: 'M07', thcOff: 'M63 P0' }));
  assert.throws(() => emitSafeGcode(crossCollide), GcodeSafetyError);
});

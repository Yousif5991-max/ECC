/** Unit tests for Fiber-Laser-only mode, 8 industrial controllers, CNC safety, shop-floor tables, and 3D sim helpers. */

import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultJob, defaultMachine, newEnd, newOpening } from '../src/engine/defaults.mjs';
import { createPlan, programFor } from '../src/engine/plan.mjs';
import { CONTROLLERS, validateCustomCode, writeGcode } from '../src/engine/gcode.mjs';
import { ASSIST_GASES, LASER_POWERS_KW, startingProcess } from '../src/engine/materials.mjs';
import { CAMERA_MODES, clampZoomDistance, sampleHeatColor } from '../src/view/tube-view.mjs';

const M = (patch = {}, headPatch = {}) => {
  const base = defaultMachine();
  return { ...base, ...patch, head: { ...base.head, ...headPatch } };
};

test('Fiber Laser verified 1–6 kW cut tables: realistic kerf, feed, assist gas, power %, and pierce delay', () => {
  assert.deepEqual(LASER_POWERS_KW, [1, 2, 3, 6]);
  for (const material of ['mild', 'stainless', 'aluminium']) {
    const p = startingProcess({ shape: 'round', od: 60.3, wall: 3, length: 300, material }, 2);
    assert.ok(p.kerf >= 0.10 && p.kerf <= 0.30, `${material} laser kerf out of range: ${p.kerf}`);
    assert.ok(ASSIST_GASES.includes(p.assistGas), `invalid gas: ${p.assistGas}`);
    assert.ok(p.laserPower >= 1 && p.laserPower <= 100);
    assert.ok(p.pierceDelay >= 0.05 && p.pierceDelay <= 1.5, `${material} pierceDelay: ${p.pierceDelay}`);
    assert.ok(p.feed >= 2500 && p.feed <= 10000, `expected realistic 2 kW 3mm feed for ${material}, got ${p.feed}`);
  }
  // 6 mm stainless at 2 kW must match published 1000 mm/min reference (not 3400 mm/min)
  const ss6 = startingProcess({ shape: 'round', od: 60.3, wall: 6, length: 300, material: 'stainless' }, 2);
  assert.equal(ss6.feed, 1000);
});

test('Default job loads cleanly with 0 errors and 0 warnings in Fiber Laser capacitive mode', () => {
  const plan = createPlan(defaultJob(), defaultMachine());
  const errors = plan.checks.filter(c => c.level === 'error');
  const warns = plan.checks.filter(c => c.level === 'warn');
  assert.equal(errors.length, 0, JSON.stringify(errors));
  assert.equal(warns.length, 0, JSON.stringify(warns));
});

test('Fiber Laser 5-axis kinematics (B0): emits G0 Y0 centerline lock, S-word power, assist gas, and capacitive follower', () => {
  const job = { ...defaultJob(), process: { laserPower: 90, assistGas: 'N2' } };
  const machine = M(
    { controller: 'cypcut', rotaryWord: 'A' },
    { capacitiveFollow: true, touchOff: false, followHeight: false },
  );
  const plan = createPlan(job, machine);
  assert.equal(plan.checks.filter(c => c.level === 'error').length, 0, JSON.stringify(plan.checks));
  const out = programFor(plan);
  const text = out.lines.map(l => l.text).join('\n');
  assert.equal(out.extension, 'nc');
  assert.ok(text.includes('G0 Y0'), 'Fiber laser must emit G0 Y0 centerline lock');
  assert.ok(text.includes('M3 S900'), 'expected S900 for 90% laser power');
  assert.ok(text.includes('M100') && text.includes('M101'), 'expected CypTube capacitive follower M100/M101');
  assert.ok(!out.lines.some(l => l.text.startsWith('G38.2')), 'capacitive follower must suppress mechanical G38.2 touch-off');
  assert.ok(text.includes('Gas:N2'), 'expected assist gas comment');
});

test('GRBL Laser mode: emits M4 S<power> dynamic laser power and omits G0 Y0 when rotaryWord is Y', () => {
  const job = { ...defaultJob(), process: { laserPower: 75, assistGas: 'O2' } };
  const machine = M(
    { controller: 'grbl', rotaryWord: 'Y' },
    { capacitiveFollow: true, touchOff: false, followHeight: false },
  );
  const plan = createPlan(job, machine);
  assert.equal(plan.checks.filter(c => c.level === 'error').length, 0);
  const text = programFor(plan).lines.map(l => l.text).join('\n');
  assert.ok(text.includes('M4 S750'), 'GRBL laser mode should emit M4 S750');
  assert.ok(!text.includes('G0 Y0\n'), 'must not emit G0 Y0 centerline lock when Y is the rotary axis');
});

test('All 8 industrial & workshop controllers generate dialect-compliant Fiber Laser G-code', () => {
  const expected = {
    cypcut: 'nc', siemens: 'mpf', fanuc: 'nc', beckhoff: 'nc',
    grblhal: 'nc', grbl: 'nc', linuxcnc: 'ngc', mach: 'tap',
  };
  assert.deepEqual(Object.keys(CONTROLLERS).sort(), Object.keys(expected).sort());

  for (const [key, ext] of Object.entries(expected)) {
    const post = CONTROLLERS[key];
    const machine = M(
      { controller: key, rotaryWord: post.rotary },
      { capacitiveFollow: true, touchOff: false, followHeight: false },
    );
    const plan = createPlan(defaultJob(), machine);
    assert.equal(plan.checks.filter(c => c.level === 'error').length, 0, `${key}: ${JSON.stringify(plan.checks)}`);
    const out = programFor(plan);
    assert.equal(out.extension, ext);
    const lines = out.lines.map(l => l.text);
    const joined = lines.join('\n');
    assert.ok(!/F(?:Infinity|NaN|0\.000)\b/.test(joined), `invalid G93 feed in ${key}`);
    assert.ok(!lines.some(l => l === 'G92.1'), `must never emit G92.1 in ${key}`);

    if (key === 'siemens') {
      assert.ok(lines.some(l => l.startsWith('; ')), 'siemens must use ; comments');
      assert.ok(!lines.some(l => l.startsWith('(')), 'siemens must never emit (...) comments');
      assert.ok(lines.includes('G710 G90 G94'), 'siemens must use G710 metric units');
      assert.ok(lines.some(l => /^G4 F\d/.test(l)), 'siemens must use G4 F<sec> dwell');
      assert.ok(lines.includes('G64'), 'siemens should emit G64');
    } else if (key === 'beckhoff') {
      assert.ok(lines.includes('G710 G90 G94'), 'beckhoff must use G710 (never G21 mirroring!)');
      assert.ok(!lines.some(l => /^G2[01]\b/.test(l)), 'beckhoff must never emit G20/G21');
      assert.ok(!lines.includes('G64'), 'beckhoff must not emit unsupported G64');
      assert.ok(lines.some(l => /^G4 F\d/.test(l)), 'beckhoff must use G4 F<sec> dwell');
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].startsWith('G53 ')) {
          assert.equal(lines[i + 1], 'G54', `beckhoff must restore G54 immediately after G53 at line ${i + 1}`);
        }
      }
    } else if (key === 'fanuc') {
      assert.equal(lines[0], '%');
      assert.equal(lines[1], 'O0001');
      assert.equal(lines[lines.length - 1], '%');
      assert.ok(lines.some(l => /^G4 X\d/.test(l)), 'fanuc must use G4 X<sec> dwell (not fractional G4 P)');
    } else if (key === 'linuxcnc') {
      assert.ok(lines.some(l => /^G4 P\d/.test(l)), 'linuxcnc must emit G4 P<sec> dwell in Fiber Laser mode');
      assert.ok(!joined.includes('QtPlasmaC'), 'linuxcnc must not emit QtPlasmaC plasma notes');
    }
  }
});

test('Safety #1: rectangular tube unset safeZ retracts above max corner radius and M30 parks with G53 without G92.1', () => {
  const job = {
    ...defaultJob(),
    tube: { shape: 'rect', od: 60.3, width: 80, height: 40, corner: 4, wall: 3, length: 300, material: 'mild' },
    left: newEnd('straight'), right: newEnd('straight'), openings: [],
  };
  const planUnset = createPlan(job, M({ safeZ: null }, { capacitiveFollow: true, touchOff: false, clearance: 15 }));
  const linesUnset = programFor(planUnset).lines.map(l => l.text);
  const firstZ = linesUnset.find(l => l.startsWith('G0 Z'));
  assert.ok(firstZ, 'expected initial G0 Z retract');
  const zVal = Number(firstZ.slice(4));
  assert.ok(zVal > 35, `expected rect-tube corner-safe Z > 35 mm, got ${zVal}`);

  const planSet = createPlan(job, M({ safeZ: -2 }, { capacitiveFollow: false, touchOff: true }));
  const linesSet = programFor(planSet).lines.map(l => l.text);
  const m30Idx = linesSet.indexOf('M30');
  assert.ok(m30Idx > 0 && linesSet[m30Idx - 2] === 'G53 G0 Z-2.000', 'expected G53 park before M30');
  assert.ok(!linesSet.includes('G92.1'));
});

test('Safety #2: Mach3 G31 probe-miss guard & Siemens MEAS=1 when mechanical touchOff is explicitly enabled', () => {
  const machPlan = createPlan(defaultJob(), M({ controller: 'mach' }, { capacitiveFollow: false, touchOff: true }));
  assert.ok(machPlan.checks.some(c => c.level === 'warn' && /G31|G28\.1/.test(c.text)));
  const machText = programFor(machPlan).lines.map(l => l.text).join('\n');
  assert.ok(machText.includes('G31') && machText.includes('G28.1'));

  const siemensTouch = createPlan(defaultJob(), M({ controller: 'siemens' }, { capacitiveFollow: false, touchOff: true }));
  const siemensLines = programFor(siemensTouch).lines.map(l => l.text);
  assert.ok(siemensLines.some(l => l.startsWith('MEAS=1 G1 Z-')), 'siemens probing must use MEAS=1 G1');
  assert.ok(!siemensLines.some(l => l.startsWith('G38.2')), 'siemens must never emit G38.2');
});

test('Safety #3: async M65 follower shutoff, follower+followHeight conflict, and thcOff M3 rejection', () => {
  const plan = createPlan(defaultJob(), M({ thcOn: 'M62 P0', thcOff: '' }, { followHeight: true }));
  assert.ok(plan.checks.some(c => c.level === 'warn' && /follower/i.test(c.text)));
  const lines = programFor(plan).lines.map(l => l.text);
  const m65Idx = lines.indexOf('M65 P0');
  assert.ok(m65Idx > 0, 'expected async M65 P0 derived from M62 P0');
  assert.equal(lines[m65Idx + 1], 'M5', 'M65 P0 must be emitted immediately before laser off');

  assert.ok(validateCustomCode('thcOff', 'M3'), 'thcOff must reject M3 laser-on command');
});

test('Safety #4: workpieceOffsetX allows chuckKeepOut > 0 with left end cuts', () => {
  const job = { ...defaultJob(), left: newEnd('straight'), right: newEnd('none'), openings: [] };
  const blocked = createPlan(job, M({ chuck: 'left', chuckKeepOut: 40, workpieceOffsetX: 0 }));
  assert.ok(blocked.checks.some(c => c.level === 'error' && /chuck keep-out/i.test(c.text)));

  const clear = createPlan(job, M({ chuck: 'left', chuckKeepOut: 40, workpieceOffsetX: 50 }));
  assert.ok(!clear.checks.some(c => /chuck keep-out/i.test(c.text)), 'workpieceOffsetX=50 should clear 40 mm keep-out');
});

test('Safety #5: G93 minimum step.d > 0 floor never emits FInfinity, FNaN, or F0', () => {
  const plan = createPlan(defaultJob(), defaultMachine());
  const injected = {
    ...plan,
    steps: [
      ...plan.steps.slice(0, 6),
      { type: 'cut', op: 0, t0: 1, t1: 1, from: { x: 10, a: 0, h: 1.5 }, to: { x: 10.001, a: 0, h: 1.5 }, level: 30.15, torch: true, d: 1e-12 },
      { type: 'cut', op: 0, t0: 1, t1: 1, from: { x: 10, a: 0, h: 1.5 }, to: { x: 10, a: 0, h: 1.5 }, level: 30.15, torch: true, d: 0 },
    ],
  };
  const text = writeGcode(injected).lines.map(l => l.text).join('\n');
  assert.ok(!/F(?:Infinity|NaN|0\.000)\b/.test(text), 'G93 must never emit FInfinity, FNaN, or F0');
});

test('Shop-floor QC checks: rotary speed limit warning & back-wall burn-through warning', () => {
  const smallSS = {
    ...defaultJob(),
    tube: { shape: 'round', od: 21.3, width: 21.3, height: 21.3, corner: 3, wall: 1.5, length: 300, material: 'stainless' },
    left: newEnd('straight'), right: newEnd('straight'), openings: [],
  };
  const plan = createPlan(smallSS, defaultMachine());
  assert.ok(plan.checks.some(c => c.level === 'warn' && /rotary speed/i.test(c.text)), 'expected rotary speed limit warning');
  assert.ok(plan.checks.some(c => c.level === 'warn' && /back-wall burn-through/i.test(c.text)), 'expected back-wall burn-through warning');
});

test('3D simulation camera modes, zoom clamp, and molten kerf heat cooling helpers', () => {
  assert.deepEqual(CAMERA_MODES, ['free', 'follow', 'macro', 'machine']);
  assert.equal(clampZoomDistance(5, 16, 2000), 16);
  assert.equal(clampZoomDistance(5000, 16, 2000), 2000);
  assert.equal(clampZoomDistance(120, 16, 2000), 120);
  assert.equal(clampZoomDistance(NaN, 16, 2000), 16);

  const hot = sampleHeatColor(0);
  const cool = sampleHeatColor(2.5);
  assert.ok(hot[0] > 0.95 && hot[1] > 0.95, 'fresh kerf must be white-hot');
  assert.ok(cool[0] < 0.1 && cool[1] < 0.1, 'cooled kerf must fade to dark charred steel');
});

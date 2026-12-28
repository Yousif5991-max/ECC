/** Unit tests for Fiber Laser mode, 8 industrial controllers, CNC safety fixes, and 3D sim helpers. */

import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultJob, defaultMachine, newEnd, newOpening } from '../src/engine/defaults.mjs';
import { createPlan, programFor } from '../src/engine/plan.mjs';
import { CONTROLLERS, writeGcode } from '../src/engine/gcode.mjs';
import { ASSIST_GASES, startingProcess } from '../src/engine/materials.mjs';
import { CAMERA_MODES, clampZoomDistance, sampleHeatColor } from '../src/view/tube-view.mjs';

const M = (patch = {}, headPatch = {}) => {
  const base = defaultMachine();
  return { ...base, ...patch, head: { ...base.head, ...headPatch } };
};

test('Fiber Laser presets: realistic kerf, assist gas, power %, short pierce delay', () => {
  for (const material of ['mild', 'stainless', 'aluminium']) {
    const p = startingProcess({ shape: 'round', od: 60.3, wall: 3, length: 300, material }, 'laser');
    assert.ok(p.kerf >= 0.15 && p.kerf <= 0.25, `${material} laser kerf out of range: ${p.kerf}`);
    assert.ok(ASSIST_GASES.includes(p.assistGas), `invalid gas: ${p.assistGas}`);
    assert.ok(p.laserPower >= 1 && p.laserPower <= 100);
    assert.ok(p.pierceDelay >= 0.05 && p.pierceDelay <= 0.3, `${material} pierceDelay: ${p.pierceDelay}`);
    assert.ok(p.feed > 4000, `expected high laser feed for ${material}, got ${p.feed}`);
  }
});

test('Fiber Laser 4-axis kinematics: emits G0 Y0 centerline lock, S-word power, assist gas, and capacitive follower', () => {
  const job = { ...defaultJob(), process: { laserPower: 90, assistGas: 'N2' } };
  const machine = M(
    { processKind: 'laser', controller: 'cypcut', rotaryWord: 'A' },
    { capacitiveFollow: true, touchOff: true, followHeight: false },
  );
  const plan = createPlan(job, machine);
  assert.equal(plan.checks.filter(c => c.level === 'error').length, 0, JSON.stringify(plan.checks));
  const out = programFor(plan);
  const text = out.lines.map(l => l.text).join('\n');
  assert.equal(out.extension, 'nc');
  assert.ok(text.includes('G0 Y0'), '4-axis fiber laser must emit G0 Y0 centerline lock');
  assert.ok(text.includes('M3 S900'), 'expected S900 for 90% laser power');
  assert.ok(text.includes('M100') && text.includes('M101'), 'expected CypTube capacitive follower M100/M101');
  assert.ok(!out.lines.some(l => l.text.startsWith('G38.2')), 'capacitive follower must suppress mechanical G38.2 touch-off');
  assert.ok(text.includes('Assist gas: N2'), 'expected assist gas comment');
});

test('GRBL Laser mode: emits M4 S<power> dynamic laser power and omits G0 Y0 when rotaryWord is Y', () => {
  const job = { ...defaultJob(), process: { laserPower: 75, assistGas: 'O2' } };
  const machine = M(
    { processKind: 'laser', controller: 'grbl', rotaryWord: 'Y' },
    { capacitiveFollow: true, touchOff: false, followHeight: false },
  );
  const plan = createPlan(job, machine);
  assert.equal(plan.checks.filter(c => c.level === 'error').length, 0);
  const text = programFor(plan).lines.map(l => l.text).join('\n');
  assert.ok(text.includes('M4 S750'), 'GRBL laser mode should emit M4 S750');
  assert.ok(!text.includes('G0 Y0\n'), 'must not emit G0 Y0 centerline lock when Y is the rotary axis');
});

test('All 8 industrial & workshop controllers generate valid G-code in both Laser and Plasma modes', () => {
  const expected = {
    cypcut: 'nc', siemens: 'mpf', fanuc: 'nc', beckhoff: 'nc',
    grblhal: 'nc', grbl: 'nc', linuxcnc: 'ngc', mach: 'tap',
  };
  assert.deepEqual(Object.keys(CONTROLLERS).sort(), Object.keys(expected).sort());

  for (const [key, ext] of Object.entries(expected)) {
    const post = CONTROLLERS[key];
    for (const processKind of ['laser', 'plasma']) {
      const machine = M(
        { processKind, controller: key, rotaryWord: post.rotary },
        { capacitiveFollow: processKind === 'laser', touchOff: processKind !== 'laser', followHeight: false },
      );
      const plan = createPlan(defaultJob(), machine);
      assert.equal(plan.checks.filter(c => c.level === 'error').length, 0, `${key}/${processKind}: ${JSON.stringify(plan.checks)}`);
      const out = programFor(plan);
      assert.equal(out.extension, ext);
      const lines = out.lines.map(l => l.text);
      const joined = lines.join('\n');
      assert.ok(!/F(?:Infinity|NaN|0\.000)\b/.test(joined), `invalid G93 feed in ${key}/${processKind}`);
      assert.ok(!lines.some(l => l === 'G92.1' || (!l.startsWith('(') && l.includes('G92.1'))), `must never emit G92.1 in ${key}/${processKind}`);
      if (key === 'fanuc') {
        assert.equal(lines[0], '%');
        assert.equal(lines[1], 'O0001');
        assert.equal(lines[lines.length - 1], '%');
      }
      if (key === 'siemens' || key === 'beckhoff') {
        assert.ok(lines.includes('G64'), `${key} should emit G64`);
      }
    }
  }
});

test('Safety #1: rectangular tube unset safeZ retracts above max corner radius and M30 parks with G53 without G92.1', () => {
  const job = {
    ...defaultJob(),
    tube: { shape: 'rect', od: 60.3, width: 80, height: 40, corner: 4, wall: 3, length: 300, material: 'mild' },
    left: newEnd('straight'), right: newEnd('straight'), openings: [],
  };
  const planUnset = createPlan(job, M({ safeZ: null }, { touchOff: false, clearance: 15 }));
  const linesUnset = programFor(planUnset).lines.map(l => l.text);
  const firstZ = linesUnset.find(l => l.startsWith('G0 Z'));
  assert.ok(firstZ, 'expected initial G0 Z retract');
  const zVal = Number(firstZ.slice(4));
  // top = 20 mm, maxRadius ~ 43.3 mm -> cornerSafe >= 15 + 23 = 38 mm
  assert.ok(zVal > 35, `expected rect-tube corner-safe Z > 35 mm, got ${zVal}`);

  const planSet = createPlan(job, M({ safeZ: -2 }, { touchOff: true }));
  const linesSet = programFor(planSet).lines.map(l => l.text);
  const m30Idx = linesSet.indexOf('M30');
  assert.ok(m30Idx > 0 && linesSet[m30Idx - 2] === 'G53 G0 Z-2.000', 'expected G53 park before M30');
  assert.ok(!linesSet.includes('G92.1'));
});

test('Safety #2: Mach3 G31 probe-miss guard and LinuxCNC QtPlasmaC double-probe suppression', () => {
  const machPlan = createPlan(defaultJob(), M({ controller: 'mach' }, { touchOff: true }));
  assert.ok(machPlan.checks.some(c => c.level === 'warn' && /G31|G28\.1/.test(c.text)));
  const machText = programFor(machPlan).lines.map(l => l.text).join('\n');
  assert.ok(machText.includes('G31') && machText.includes('G28.1'));

  const qtpPlan = createPlan(defaultJob(), M({ controller: 'linuxcnc', qtplasmacOhmic: true }, { touchOff: true }));
  const qtpText = programFor(qtpPlan).lines.map(l => l.text).join('\n');
  const qtpLines = programFor(qtpPlan).lines.map(l => l.text);
  assert.ok(!qtpLines.some(l => l.startsWith('G38.2')), 'QtPlasmaC managed mode must suppress manual G38.2');
  assert.ok(!qtpLines.some(l => l.startsWith('G92 Z')), 'QtPlasmaC managed mode must suppress manual G92 Z');
});

test('Safety #3: THC async M65 derivation and THC + followHeight conflict warning', () => {
  const plan = createPlan(defaultJob(), M({ thcOn: 'M62 P0', thcOff: '' }, { followHeight: true }));
  assert.ok(plan.checks.some(c => c.level === 'warn' && /height control/i.test(c.text)));
  const lines = programFor(plan).lines.map(l => l.text);
  const m65Idx = lines.indexOf('M65 P0');
  assert.ok(m65Idx > 0, 'expected async M65 P0 derived from M62 P0');
  assert.equal(lines[m65Idx + 1], 'M5', 'M65 P0 must be emitted immediately before torch off');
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
  // Inject a degenerate zero-distance cut step directly into writeGcode to verify the hard floor.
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

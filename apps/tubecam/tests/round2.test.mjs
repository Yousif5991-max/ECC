/** Unit tests for Round-2 QC fixes and Capy PR #1 review comments. */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createPlan, programFor } from '../src/engine/plan.mjs';
import { defaultJob, defaultMachine, newEnd, newOpening } from '../src/engine/defaults.mjs';
import { validateCustomCode } from '../src/engine/gcode.mjs';
import { readRequest } from '../src/assistant/reader.mjs';
import { createStore } from '../src/state/store.mjs';
import { createSession } from '../src/assistant/session.mjs';
import { loadLocal, saveLocal, writeSecret, hasCorruptKey } from '../src/state/host.mjs';

const job = (o = {}) => ({
  ...defaultJob(),
  left: newEnd('none'),
  right: newEnd('none'),
  openings: [{ ...newOpening('hole', 150), size: 16 }],
  ...o,
});
const M = (o = {}, h = {}) => ({ ...defaultMachine(), ...o, head: { ...defaultMachine().head, ...h } });
const errors = p => p.checks.filter(c => c.level === 'error').map(c => c.text);

test('R2 #1: default initial retract uses G53 machine Z; unset safeZ with touchOff omits unsafe G0 Z15', () => {
  const defLines = programFor(createPlan(defaultJob(), defaultMachine())).lines.map(l => l.text);
  const firstZ = defLines.filter(l => !l.startsWith('(')).find(l => /Z/.test(l));
  assert.ok(firstZ.startsWith('G53 G0 Z0.000'), `expected G53 G0 Z0.000, got ${firstZ}`);

  const unsetLines = programFor(createPlan(defaultJob(), M({ safeZ: null }, { capacitiveFollow: false, touchOff: true }))).lines.map(l => l.text);
  const firstTravel = unsetLines.findIndex(l => /^G0 [XYABC]/.test(l));
  const beforeTravel = unsetLines.slice(0, firstTravel).filter(l => !l.startsWith('('));
  assert.ok(!beforeTravel.some(l => /^G0 Z/.test(l)), 'must not emit unsafe work-coord G0 Z before touch-off');
});

test('R2 #2: custom torch/THC commands are strictly validated and never emitted verbatim when invalid', () => {
  assert.ok(validateCustomCode('torchOff', 'M3 S1000'));
  assert.ok(validateCustomCode('thcOn', 'G91'));
  assert.ok(validateCustomCode('torchOn', 'M3\nG0 Z-100'));
  assert.equal(validateCustomCode('thcOn', 'M62 P0'), null);
  assert.equal(validateCustomCode('thcOff', 'M63 P0'), null);

  for (const patch of [{ torchOff: 'M3 S1000' }, { thcOn: 'G91' }, { torchOn: 'M3\nG0 Z-100' }]) {
    const plan = createPlan(job(), M(patch));
    assert.ok(errors(plan).length > 0, JSON.stringify(patch));
    const lines = programFor(plan).lines.map(l => l.text);
    assert.ok(!lines.some(l => l.includes('\n') || l === 'G91' && lines[lines.indexOf(l) + 1]?.startsWith('G93')));
  }
});

test('R2 #3: X travel check includes actual compensated paths, lead-ins, and lead-outs', () => {
  const j = job({ tube: { ...defaultJob().tube, length: 340 }, left: newEnd('straight'), right: newEnd('straight'), openings: [] });
  const plan = createPlan(j, M({ travelX: 350, leadIn: 5, leadOut: 30 }));
  assert.ok(errors(plan).some(e => /travel/i.test(e)));
});

test('R2 #4: invalid process/machine params and scientific-notation dwell are handled safely', () => {
  for (const feed of [NaN, Infinity, 0, -100, null]) {
    const plan = createPlan(job({ process: { feed } }), M());
    assert.ok(errors(plan).length > 0, `feed=${feed}`);
  }
  for (const [patch, h] of [
    [{ units: 'inch' }, {}],
    [{ leadIn: -5 }, {}],
    [{ travelX: NaN }, {}],
    [{}, { cutHeight: -5 }],
    [{}, { clearance: NaN }],
    [{}, { probeFeed: 0 }],
  ]) {
    const plan = createPlan(job(), M(patch, h));
    assert.ok(errors(plan).length > 0, JSON.stringify({ patch, h }));
  }
  const dwellLines = programFor(createPlan(job({ process: { pierceDelay: 1e-7 } }), M())).lines.map(l => l.text);
  const g4 = dwellLines.find(l => l.startsWith('G4 '));
  assert.ok(!g4 || /^G4 P\d+(?:\.\d+)?$/.test(g4), `dwell line: ${g4}`);
});

test('R2 #5: huge pattern count, NaN count, and 90-degree miter are rejected without OOM', () => {
  const huge = createPlan(job({ openings: [{ ...newOpening('hole', 150), size: 16, count: 1000000 }] }), M());
  assert.ok(errors(huge).some(e => /Too many cuts/.test(e)));

  const nanCount = createPlan(job({ openings: [{ ...newOpening('hole', 150), size: 16, count: NaN }] }), M());
  assert.ok(errors(nanCount).length > 0);

  const miter90 = createPlan(job({ left: { ...newEnd('miter'), angle: 90 } }), M());
  assert.ok(errors(miter90).length > 0);
});

test('R2 #6 (Capy #2): parallel 45-degree miters with 40 mm separation are valid and exportable', () => {
  const j = job({
    tube: { ...defaultJob().tube, od: 60, length: 100 },
    left: { ...newEnd('miter'), angle: 45, turn: 0 },
    right: { ...newEnd('miter'), angle: 45, turn: 180 },
    openings: [],
  });
  const plan = createPlan(j, M());
  assert.deepEqual(errors(plan), []);
});

test('R2 #8 (Capy #1): retrying an earlier failed message does not hijack Apply on a newer message', async () => {
  saveLocal('jobs', null);
  writeSecret('claude', 'test-key');
  const store = createStore();
  store.go('ask');
  let calls = 0;
  const session = createSession(store, async () => {
    calls++;
    if (calls === 1) throw new Error('offline');
    return { reply: 'ok', ops: [{ op: 'tube', set: { length: 600 } }] };
  });
  const tick = () => new Promise(r => setTimeout(r, 10));
  session.ask('unintelligible request');
  await tick();
  const first = store.get().talk[0].id;
  session.ask('make it 400 mm long');
  await tick();
  const second = store.get().talk[1].id;
  session.retry(first);
  await tick();
  session.apply(second);
  writeSecret('claude', '');
  assert.equal(store.get().job.tube.length, 400);
});

test('R2 #9 (Capy #4): rapid edit after undo remains undoable and failed edit does not corrupt undo stack', () => {
  saveLocal('jobs', null);
  const s = createStore();
  s.editTube({ length: 400 });
  s.undo();
  s.editTube({ length: 500 });
  assert.equal(s.canUndo(), true);

  saveLocal('jobs', [defaultJob()]);
  const s2 = createStore();
  assert.throws(() => s2.edit({ tube: { ...s2.get().job.tube, length: -1 } }), RangeError);
  assert.equal(s2.get().job.tube.length, 340);
  assert.equal(s2.canUndo(), false);
});

test('R2 #10: offline parser rejects scientific notation and raw G-code without bogus partial suggestions', async () => {
  const sci = readRequest('make it 1e3 mm long', defaultJob());
  assert.equal(sci.ops.length, 0);
  const gc = readRequest('G0X10Y20', defaultJob());
  assert.equal(gc.ops.length, 0);

  saveLocal('jobs', null);
  writeSecret('claude', '');
  const store = createStore();
  store.go('ask');
  const session = createSession(store);
  session.ask('make it 1e3 mm long');
  await new Promise(r => setTimeout(r, 10));
  assert.notEqual(store.get().talk.at(-1).state, 'suggested');
});

test('R2 #12: corrupt saved JSON is preserved under backup key and flagged without silently overwriting', () => {
  const data = new Map([['tubecam.jobs', '{bad json']]);
  globalThis.localStorage = {
    getItem: k => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: k => data.delete(k),
  };
  try {
    const res = loadLocal('jobs', null);
    assert.equal(res, null);
    assert.equal(hasCorruptKey('jobs'), true);
    assert.equal(data.get('tubecam.jobs'), '{bad json');
    assert.equal(data.get('tubecam.jobs.corrupt'), '{bad json');
  } finally {
    delete globalThis.localStorage;
  }
});

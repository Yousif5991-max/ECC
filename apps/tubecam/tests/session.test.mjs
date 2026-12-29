/** The Ask conversation and the part it changes, without a screen or a network. */

import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';

import { createSession } from '../src/assistant/session.mjs';
import { saveLocal, writeSecret } from '../src/state/host.mjs';

/** An AI service with one model that answered when tested. */
const READY = { endpoint: 'https://ai.test/v1', model: 'test-model', models: [{ id: 'test-model', ms: 300, json: true }] };
const setUp = ready => saveLocal('ai', ready ? READY : {});
import { createStore } from '../src/state/store.mjs';

const SADDLE = [{ op: 'end', target: 'left', type: '', set: { type: 'saddle', mate: 76.1, angle: 60 } }];
const UNREADABLE = 'make it lighter without losing strength';

/** The AI, answering only when the test says so. */
function pendingAi() {
  const asked = [];
  const ask = request => new Promise((answer, fail) => {
    asked.push({ ...request, answer, fail });
    request.signal.addEventListener('abort', () => fail(new DOMException('stopped', 'AbortError')));
  });
  return { ask, asked };
}

const settled = () => new Promise(resolve => setTimeout(resolve, 0));
const last = store => store.get().talk.at(-1);

beforeEach(() => {
  saveLocal('jobs', null);
  writeSecret('ai', '');
  setUp(false);
});

function open({ tab = 'ask', key = 'test-key' } = {}) {
  setUp(Boolean(key));
  const store = createStore();
  const ai = pendingAi();
  store.go(tab);
  return { store, session: createSession(store, ai.ask), asked: ai.asked };
}

test('an answer that arrives on another tab leaves the part and its program alone', async () => {
  const { store, session, asked } = open();
  session.ask(UNREADABLE);
  store.go('gcode');
  const { plan } = store.get();
  asked[0].answer({ reply: 'Done.', ops: SADDLE });
  await settled();

  assert.equal(store.get().proposal, null);
  assert.equal(store.get().plan, plan);
  assert.equal(last(store).state, 'suggested');
  assert.equal(store.get().toast.text, 'The AI has answered');

  store.get().toast.action.run();
  session.resume();
  assert.equal(store.get().tab, 'ask');
  assert.equal(store.get().proposal.left.type, 'saddle');
});

test('opening another part stops a request that is still running', async () => {
  const { store, session, asked } = open();
  session.ask(UNREADABLE);
  store.newJob();
  await settled();
  assert.equal(asked[0].signal.aborted, true);
  assert.equal(store.get().proposal, null);
});

test('undo while a suggestion is open keeps the suggestion usable', () => {
  const { store, session } = open({ key: '' });
  store.editTube({ length: 400 });
  session.ask('Cut both ends at 30\u00b0');
  store.undo();
  session.apply(last(store).id);
  assert.equal(last(store).state, 'applied');
  assert.equal(store.get().job.left.angle, 30);
  assert.equal(store.get().job.tube.length, 340);
});

test('a suggestion that no longer changes anything is not called applied', () => {
  const { store, session } = open({ key: '' });
  session.ask('Cut both ends at 30\u00b0');
  const { proposal } = store.get();
  store.edit(() => proposal);
  session.apply(last(store).id);
  assert.equal(last(store).state, 'dropped');
});

test('a request read only in part can go to the AI once one is set up', async () => {
  const { store, session, asked } = open({ key: '' });
  session.ask('make the holes 18 and polish the welds');
  assert.equal(last(store).state, 'suggested');
  assert.equal(last(store).missed.length, 1);

  setUp(true);
  session.retry(last(store).id);
  assert.equal(store.get().proposal, null);
  assert.equal(last(store).state, 'working');
  assert.equal(asked[0].request, 'make the holes 18 and polish the welds');
});

test('trying an earlier request again leaves one suggestion, and Apply makes its changes', async () => {
  const { store, session, asked } = open();
  session.ask(UNREADABLE);
  asked[0].fail(new Error('offline'));
  await settled();
  const earlier = last(store).id;
  session.ask('Cut both ends at 30\u00b0');
  const newer = last(store).id;
  assert.equal(last(store).state, 'suggested');

  session.retry(earlier);
  asked[1].answer({ reply: 'Done.', ops: SADDLE });
  await settled();
  const states = Object.fromEntries(store.get().talk.map(t => [t.id, t.state]));
  assert.deepEqual(states, { [earlier]: 'suggested', [newer]: 'dropped' });

  session.apply(earlier);
  assert.equal(store.get().job.left.type, 'saddle');
  assert.equal(store.get().job.right.type, 'saddle', 'the 30\u00b0 ends from the other suggestion are not applied');
});

test('an answer that comes in while a newer suggestion is open replaces it', async () => {
  const { store, session, asked } = open();
  session.ask(UNREADABLE);
  asked[0].fail(new Error('offline'));
  await settled();
  const earlier = last(store).id;
  session.ask('Cut both ends at 30\u00b0');
  session.retry(earlier);
  // The last entry is not the one working, so there is room to ask again.
  session.ask('make the holes 16 mm');
  const newest = last(store).id;
  assert.equal(last(store).state, 'suggested');

  asked[1].answer({ reply: 'Done.', ops: SADDLE });
  await settled();
  assert.deepEqual(store.get().talk.filter(t => t.state === 'suggested').map(t => t.id), [earlier]);
  assert.equal(store.get().talk.find(t => t.id === newest).state, 'dropped');
  assert.equal(store.get().proposal.left.type, 'saddle');
});

test('an edit right after undo or redo is its own undo step', () => {
  const { store } = open({ tab: 'tube' });
  store.editTube({ length: 400 });
  store.undo();
  store.editTube({ length: 500 });
  assert.equal(store.canUndo(), true);
  store.undo();
  assert.equal(store.get().job.tube.length, 340);

  store.editTube({ length: 400 });
  store.undo();
  store.redo();
  store.editTube({ length: 500 });
  store.undo();
  assert.equal(store.get().job.tube.length, 400);
});

test('the first edit to another part can be undone', () => {
  const { store } = open({ tab: 'tube' });
  store.editTube({ length: 400 });
  store.copyJob();
  store.editTube({ length: 450 });
  assert.equal(store.canUndo(), true);
  store.undo();
  assert.equal(store.get().job.tube.length, 400);
});

test('the AI is told what was asked before and whether it was applied', () => {
  const { session, store, asked } = open();
  session.ask('Cut both ends at 30\u00b0');
  session.apply(last(store).id);
  session.ask('now make it a bit steeper than that');
  assert.deepEqual(asked[0].earlier.map(({ said, applied }) => [said, applied]), [['Cut both ends at 30\u00b0', true]]);
});

test('an offer to undo goes away once something else has changed', () => {
  const { store } = open({ tab: 'cuts' });
  store.removeOpening(store.get().job.openings[0].id);
  assert.equal(store.get().toast.action.label, 'Undo');
  store.editEnd('left', { angle: 20 });
  assert.equal(store.get().toast, null);
});

test('undoing a deleted part cannot lose a part made since', () => {
  const { store } = open({ tab: 'tube' });
  store.copyJob();
  const [, other] = store.get().jobs;
  store.removeJob(other.id);
  store.newJob();
  assert.equal(store.get().toast, null);
  assert.ok(store.get().jobs.some(j => j.id === store.get().job.id));
});

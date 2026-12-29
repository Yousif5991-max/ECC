/**
 * The conversation in the Ask tab. Each entry keeps the operations rather than
 * a finished part, so a suggestion always applies to the part as it is now.
 */

import { newId } from '../engine/defaults.mjs';
import { askAi, explain, wasStopped } from './ai.mjs';
import { aiConfig, aiReady, dropModel } from './config.mjs';
import { applyOps } from './ops.mjs';
import { readRequest } from './reader.mjs';

/** True once an AI service and a model that answers are set up in Settings. */
export const canAskAi = aiReady;

/** The last few exchanges, so that "make it bigger" has something to refer to. */
const before = (talk, id) => talk.slice(0, talk.findIndex(t => t.id === id)).slice(-4)
  .map(({ said, changes, reply, state }) => ({ said, changes, reply, applied: state === 'applied' }));

export function createSession(store, ask = askAi) {
  let running = null;

  const update = (id, patch) => store.set({ talk: store.get().talk.map(t => (t.id === id ? { ...t, ...patch } : t)) });

  // Opening another part clears the conversation, and with it an answer still on its way.
  store.subscribe(({ talk }) => {
    if (running && !talk.length) running.abort();
  });

  /**
   * Works out what a suggestion changes. Returns false when that is nothing.
   * Only the Ask tab shows it on the tube: anywhere else the part on screen,
   * and the program written from it, stay the ones being worked on.
   * One suggestion is open at a time, so any other one still open is dropped.
   */
  function show(id) {
    const { talk, job, machine, tab } = store.get();
    const entry = talk.find(t => t.id === id);
    const { job: next, changes, warnings, sources } = applyOps(job, entry.ops, machine.units);
    if (!changes.length) return false;
    store.set({
      talk: talk.map(t => {
        if (t.id === id) return { ...t, state: 'suggested', changes, warnings };
        return t.state === 'suggested' ? { ...t, state: 'dropped' } : t;
      }),
    });
    if (tab === 'ask') store.preview(next, sources);
    return true;
  }

  async function think(id) {
    const { talk, job, plan, machine } = store.get();
    const { said } = talk.find(t => t.id === id);
    let device;
    try {
      device = readRequest(said, job, machine.units);
      if (device.ops.length && !device.missed.length) {
        update(id, { by: 'device', ops: device.ops, missed: [] });
        if (!show(id)) update(id, { state: 'said', reply: 'The part is already like that.' });
        return;
      }
      if (!canAskAi()) {
        update(id, { by: 'device', ops: device.ops, missed: device.missed });
        if (!device.ops.length || !show(id)) update(id, { state: 'needs-key' });
        return;
      }
    } catch (error) {
      update(id, { state: 'failed', reply: explain(error) });
      return;
    }

    update(id, { by: 'ai', state: 'working', ops: [], missed: [], model: null });
    running?.abort();
    const mine = new AbortController();
    running = mine;
    try {
      const answer = await ask({
        config: aiConfig(), request: said, earlier: before(talk, id),
        job, checks: plan.checks, units: machine.units, signal: mine.signal, onFail: dropModel,
      });
      mine.signal.throwIfAborted();
      update(id, { reply: answer.reply, ops: answer.ops, model: answer.model ?? null });
      if (!show(id)) update(id, { state: 'said' });
      if (store.get().tab !== 'ask') store.toast('The AI has answered', { label: 'Show', run: () => store.go('ask') });
    } catch (error) {
      update(id, wasStopped(error) ? { state: 'stopped' } : { state: 'failed', reply: explain(error) });
    } finally {
      if (running === mine) running = null;
    }
  }

  /** A suggestion left open is dropped when something else is asked. */
  function settle() {
    store.dropPreview();
    store.set({ talk: store.get().talk.map(t => (t.state === 'suggested' ? { ...t, state: 'dropped' } : t)) });
  }

  return {
    ask(text) {
      settle();
      const id = newId();
      store.set({ talk: [...store.get().talk, { id, said: text.trim(), state: 'working', ops: [], changes: [], missed: [] }] });
      think(id);
    },
    retry(id) {
      settle();
      think(id);
    },
    stop: () => running?.abort(),
    /** Puts an open suggestion back on the tube after another tab, an undo or an edit. */
    resume() {
      const open = store.get().talk.find(t => t.state === 'suggested');
      if (open && !show(open.id)) update(open.id, { state: 'dropped' });
    },
    /** Makes this entry's own changes to the part as it is now, whatever is on the tube. */
    apply(id) {
      const { talk, job, machine } = store.get();
      const { job: next, changes } = applyOps(job, talk.find(t => t.id === id).ops, machine.units);
      if (changes.length) store.edit(() => next);
      else store.dropPreview();
      update(id, { state: changes.length ? 'applied' : 'dropped' });
    },
    discard(id) {
      store.dropPreview();
      update(id, { state: 'dropped' });
    },
  };
}

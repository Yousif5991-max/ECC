/** App state: the job with undo, the machine, and what is on screen. */

import { createPlan } from '../engine/plan.mjs';
import { blankJob, defaultJob, defaultMachine, newId, newOpening } from '../engine/defaults.mjs';
import { fitTube } from '../engine/limits.mjs';
import { length } from './format.mjs';
import { hasCorruptKey, loadLocal, saveLocal } from './host.mjs';

const HISTORY = 60;
const MERGE_MS = 900;

const planFor = (job, machine) => createPlan(job, machine, mm => length(mm, machine.units));

export function createStore() {
  const base = defaultMachine();
  const stored = loadLocal('machine', {});
  const machine = { ...base, ...stored, head: { ...base.head, ...stored.head } };
  const saved = loadLocal('jobs', null);
  const validSaved = Array.isArray(saved)
    ? saved.filter(j => {
        try {
          planFor(j, machine);
          return true;
        } catch {
          return false;
        }
      })
    : [];
  const corruptStorage = hasCorruptKey('jobs') || (Array.isArray(saved) && validSaved.length < saved.length);
  const jobs = validSaved.length ? validSaved : [defaultJob()];
  const job = jobs[0];

  let state = {
    corruptStorage,
    jobs,
    job,
    machine,
    plan: planFor(job, machine),
    tab: 'tube',
    editing: null,
    adding: false,
    flat: false,
    sheet: 'half',
    dialog: null,
    proposal: null,
    proposed: [],
    talk: [],
    toast: null,
    refit: 0,
    theme: loadLocal('theme', 'light'),
  };
  let past = [];
  let future = [];
  let lastEdit = { key: null, at: 0 };
  const listeners = new Set();

  const set = patch => {
    state = { ...state, ...patch };
    for (const fn of listeners) fn(state);
  };

  const keep = next => {
    const list = state.jobs.map(j => (j.id === next.id ? next : j));
    saveLocal('jobs', list);
    return list;
  };

  // Validate and compute plan before persisting so invalid jobs are never saved.
  const show = (next, extra = {}) => {
    const plan = planFor(next, state.machine);
    set({
      job: next, jobs: keep(next), plan, proposal: null, proposed: [], toast: null, ...extra,
    });
  };

  const stillThere = (next, editing) => (
    editing === 'left' || editing === 'right' || next.openings.some(o => o.id === editing) ? editing : null);

  return {
    get: () => state,
    set,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,

    /** Change the job. Quick edits to the same field become one undo step. */
    edit(change, key = null, extra) {
      const next = typeof change === 'function' ? change(state.job) : { ...state.job, ...change };
      // Validate before mutating undo/redo history so failed edits leave history intact.
      const plan = planFor(next, state.machine);
      const now = Date.now();
      const merge = key && key === lastEdit.key && now - lastEdit.at < MERGE_MS;
      if (!merge) past = [...past.slice(-HISTORY), state.job];
      lastEdit = { key, at: now };
      future = [];
      set({
        job: next, jobs: keep(next), plan, proposal: null, proposed: [], toast: null, ...extra,
      });
    },
    /** Ends the current run of merged edits, for example when a drag stops. */
    settle() {
      lastEdit = { key: null, at: 0 };
    },
    undo() {
      if (!past.length) return;
      lastEdit = { key: null, at: 0 };
      future = [state.job, ...future];
      const next = past[past.length - 1];
      past = past.slice(0, -1);
      show(next, { editing: stillThere(next, state.editing) });
    },
    redo() {
      if (!future.length) return;
      lastEdit = { key: null, at: 0 };
      past = [...past, state.job];
      const [next, ...rest] = future;
      future = rest;
      show(next, { editing: stillThere(next, state.editing) });
    },
    editTube(patch, key) {
      this.edit(j => ({ ...j, tube: fitTube({ ...j.tube, ...patch }) }), key ?? `tube.${Object.keys(patch)}`);
    },
    editEnd(side, patch) {
      this.edit(j => ({ ...j, [side]: { ...j[side], ...patch } }), `${side}.${Object.keys(patch)}`);
    },
    editOpening(id, patch, key) {
      this.edit(j => ({ ...j, openings: j.openings.map(o => (o.id === id ? { ...o, ...patch } : o)) }),
        `${id}.${key ?? Object.keys(patch)}`);
    },
    addOpening(type) {
      const opening = newOpening(type, Math.round(state.job.tube.length / 2));
      this.edit(j => ({ ...j, openings: [...j.openings, opening] }), null, { editing: opening.id, adding: false });
    },
    copyOpening(id) {
      const from = state.job.openings.find(o => o.id === id);
      const shift = (from.length ?? from.size) + 15;
      const x = from.x + shift < state.job.tube.length ? from.x + shift : Math.max(0, from.x - shift);
      const opening = { ...from, id: newId(), x };
      this.edit(j => ({ ...j, openings: [...j.openings, opening] }), null, { editing: opening.id });
    },
    removeOpening(id) {
      this.edit(j => ({ ...j, openings: j.openings.filter(o => o.id !== id) }), null, { editing: null });
      this.toast('Opening removed', { label: 'Undo', run: () => this.undo() });
    },
    editMachine(patch) {
      const next = { ...state.machine, ...patch };
      const plan = planFor(state.proposal ?? state.job, next);
      saveLocal('machine', next);
      set({ machine: next, plan });
    },
    editHead(patch) {
      this.editMachine({ head: { ...state.machine.head, ...patch } });
    },
    setTheme(theme) {
      saveLocal('theme', theme);
      set({ theme });
    },

    go(tab) {
      this.dropPreview();
      set({ tab, adding: false });
    },
    openCut(source) {
      this.dropPreview();
      set({ tab: 'cuts', editing: source, adding: false });
    },

    /** Show a suggested job in the viewport without keeping it. */
    preview(next, sources) {
      set({ proposal: next, plan: planFor(next, state.machine), proposed: sources });
    },
    dropPreview() {
      if (state.proposal) set({ proposal: null, plan: planFor(state.job, state.machine), proposed: [] });
    },
    takePreview() {
      if (state.proposal) this.edit(() => state.proposal);
    },

    openJob(id) {
      const next = state.jobs.find(j => j.id === id);
      past = [];
      future = [];
      lastEdit = { key: null, at: 0 };
      const jobsNow = [next, ...state.jobs.filter(j => j.id !== id)];
      saveLocal('jobs', jobsNow);
      set({ job: next, jobs: jobsNow, plan: planFor(next, state.machine), editing: null, adding: false, proposal: null, proposed: [], talk: [], toast: null, dialog: null, refit: state.refit + 1 });
    },
    newJob() {
      const next = { ...blankJob(), id: newId() };
      state = { ...state, jobs: [next, ...state.jobs] };
      this.openJob(next.id);
      set({ tab: 'tube' });
    },
    copyJob() {
      const next = { ...state.job, id: newId(), name: `${state.job.name} copy` };
      state = { ...state, jobs: [next, ...state.jobs] };
      this.openJob(next.id);
    },
    removeJob(id) {
      const before = state.jobs;
      const put = jobs => {
        saveLocal('jobs', jobs);
        set({ jobs });
      };
      put(before.filter(j => j.id !== id));
      this.toast('Part deleted', { label: 'Undo', run: () => put(before) });
    },

    toast(text, action) {
      const toast = { text, action, id: Date.now() };
      set({ toast });
      setTimeout(() => {
        if (state.toast?.id === toast.id) set({ toast: null });
      }, action ? 6000 : 3200);
    },
  };
}

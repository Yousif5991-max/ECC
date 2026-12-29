/** App state: the job with undo, the machine, and what is on screen. */

import { createPlan } from '../engine/plan.mjs';
import { CONTROLLERS } from '../engine/gcode.mjs';
import { blankJob, defaultJob, defaultMachine, newId, newOpening } from '../engine/defaults.mjs';
import { fitTube } from '../engine/limits.mjs';
import { length } from './format.mjs';
import { getStorageStatus, loadLocal, saveLocal } from './host.mjs';

const HISTORY = 60;
const MERGE_MS = 900;

const planFor = (job, machine) => createPlan(job, machine, mm => length(mm, machine.units));

const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPos = v => typeof v === 'number' && Number.isFinite(v) && v > 0;
const isNonNeg = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isFin = v => typeof v === 'number' && Number.isFinite(v);
const isBool = v => typeof v === 'boolean';
const isStr = v => typeof v === 'string';

const STARFIRE_DEFAULTS = {
  model: 'SF-2100C',
  feedMode: 'G94',
  dwellMode: 'G04P',
  lineNumbers: false,
  endCode: 'M30',
  kerfCancel: true,
};
const STARFIRE_MODELS = new Set(['SF-2100C', 'SF-2100S', 'SF-2200S', 'SF-2300S']);
const STARFIRE_FEEDS = new Set(['G94', 'G93']);
const STARFIRE_DWELLS = new Set(['G04P', 'G04X', 'internal']);
const STARFIRE_ENDS = new Set(['M30', 'M02']);

function sanitizeMachineWithStatus(raw) {
  const base = defaultMachine();
  let repaired = false;
  if (!isPlainObject(raw)) {
    repaired = raw !== undefined;
    raw = {};
  }
  const pick = (obj, key, fallback, valid) => {
    const v = obj[key];
    if (v === undefined) return fallback;
    if (valid(v)) return v;
    repaired = true;
    return fallback;
  };

  const controller = pick(raw, 'controller', base.controller, v => typeof v === 'string' && Object.hasOwn(CONTROLLERS, v));
  const post = CONTROLLERS[controller];
  const defaultRotary = post?.allowedRotaries?.includes(base.rotaryWord) ? base.rotaryWord : (post?.rotary ?? base.rotaryWord);
  const rotaryWord = pick(raw, 'rotaryWord', defaultRotary, v => typeof v === 'string' && (post?.allowedRotaries?.includes(v) ?? false));

  let rawHead = raw.head;
  if (rawHead !== undefined && !isPlainObject(rawHead)) {
    repaired = true;
    rawHead = {};
  } else {
    rawHead = rawHead ?? {};
  }

  // Preserve user-configured head height ordering (e.g. pierceHeight < cutHeight) so runChecks still flags it.
  const head = {
    touchOff: pick(rawHead, 'touchOff', base.head.touchOff, isBool),
    followHeight: pick(rawHead, 'followHeight', base.head.followHeight, isBool),
    switchTravel: pick(rawHead, 'switchTravel', base.head.switchTravel, isNonNeg),
    probeFeed: pick(rawHead, 'probeFeed', base.head.probeFeed, isPos),
    probeDistance: pick(rawHead, 'probeDistance', base.head.probeDistance, isPos),
    pierceHeight: pick(rawHead, 'pierceHeight', base.head.pierceHeight, isFin),
    cutHeight: pick(rawHead, 'cutHeight', base.head.cutHeight, isFin),
    plungeFeed: pick(rawHead, 'plungeFeed', base.head.plungeFeed, isPos),
    clearance: pick(rawHead, 'clearance', base.head.clearance, isFin),
  };

  const machine = {
    controller,
    rotaryWord,
    rotaryUnits: pick(raw, 'rotaryUnits', base.rotaryUnits, v => v === 'deg' || v === 'mm'),
    rotaryReverse: pick(raw, 'rotaryReverse', base.rotaryReverse, isBool),
    units: pick(raw, 'units', base.units, v => v === 'mm' || v === 'in'),
    chuck: pick(raw, 'chuck', base.chuck, v => v === 'left' || v === 'right'),
    chuckKeepOut: pick(raw, 'chuckKeepOut', base.chuckKeepOut, isNonNeg),
    safeZ: pick(raw, 'safeZ', base.safeZ, v => v === null || isFin(v)),
    rotaryLimit: pick(raw, 'rotaryLimit', base.rotaryLimit, isNonNeg),
    unwindRotary: pick(raw, 'unwindRotary', base.unwindRotary, isBool),
    dwellUnits: pick(raw, 'dwellUnits', base.dwellUnits, v => v === 's' || v === 'ms'),
    torchOn: pick(raw, 'torchOn', base.torchOn, isStr),
    torchOff: pick(raw, 'torchOff', base.torchOff, isStr),
    thcOn: pick(raw, 'thcOn', base.thcOn, isStr),
    thcOff: pick(raw, 'thcOff', base.thcOff, isStr),
    travelX: pick(raw, 'travelX', base.travelX, isPos),
    rapidX: pick(raw, 'rapidX', base.rapidX, isPos),
    rapidA: pick(raw, 'rapidA', base.rapidA, isPos),
    rapidZ: pick(raw, 'rapidZ', base.rapidZ, isPos),
    leadIn: pick(raw, 'leadIn', base.leadIn, isNonNeg),
    overcut: pick(raw, 'overcut', base.overcut, isNonNeg),
    leadOut: pick(raw, 'leadOut', base.leadOut, isNonNeg),
    head,
  };

  const hasBaseStarfire = isPlainObject(base.starfire);
  if (raw.starfire !== undefined && !isPlainObject(raw.starfire)) {
    repaired = true;
    if (hasBaseStarfire) machine.starfire = { ...base.starfire };
  } else if (isPlainObject(raw.starfire) || hasBaseStarfire) {
    const sfBase = hasBaseStarfire ? base.starfire : STARFIRE_DEFAULTS;
    const sfRaw = raw.starfire ?? {};
    machine.starfire = {
      model: pick(sfRaw, 'model', sfBase.model, v => STARFIRE_MODELS.has(v)),
      feedMode: pick(sfRaw, 'feedMode', sfBase.feedMode, v => STARFIRE_FEEDS.has(v)),
      dwellMode: pick(sfRaw, 'dwellMode', sfBase.dwellMode, v => STARFIRE_DWELLS.has(v)),
      lineNumbers: pick(sfRaw, 'lineNumbers', sfBase.lineNumbers, isBool),
      endCode: pick(sfRaw, 'endCode', sfBase.endCode, v => STARFIRE_ENDS.has(v)),
      kerfCancel: pick(sfRaw, 'kerfCancel', sfBase.kerfCancel, isBool),
    };
  }

  return { machine, repaired };
}

export const sanitizeMachine = raw => sanitizeMachineWithStatus(raw).machine;

function sanitizeJobWithStatus(raw) {
  if (!isPlainObject(raw)) return null;
  const idOk = typeof raw.id === 'string' && raw.id.trim().length > 0;
  const nameOk = typeof raw.name === 'string' && raw.name.trim().length > 0;
  const proc = raw.process;
  const procOk = proc === undefined || isPlainObject(proc);
  if (idOk && nameOk && procOk) return { job: raw, repaired: false };
  const job = { ...raw };
  if (!idOk) job.id = newId();
  if (!nameOk) job.name = 'Untitled part';
  if (!procOk) job.process = {};
  return { job, repaired: true };
}

export function createStore() {
  const storedMachine = loadLocal('machine', null);
  let machine;
  let machineRepaired = false;
  if (storedMachine === null) {
    machine = defaultMachine();
  } else {
    ({ machine, repaired: machineRepaired } = sanitizeMachineWithStatus(storedMachine));
  }

  const saved = loadLocal('jobs', null);
  const rawTheme = loadLocal('theme', 'light');
  const { corruptKeys } = getStorageStatus();
  const machineCorrupt = corruptKeys.includes('machine');
  const jobsCorrupt = corruptKeys.includes('jobs');

  const validPairs = [];
  let jobsRepaired = false;
  if (saved !== null) {
    if (!Array.isArray(saved)) {
      jobsRepaired = true;
    } else {
      for (const rawJob of saved) {
        const sanitized = sanitizeJobWithStatus(rawJob);
        if (!sanitized) {
          jobsRepaired = true;
          continue;
        }
        try {
          validPairs.push({ job: sanitized.job, plan: planFor(sanitized.job, machine) });
          if (sanitized.repaired) jobsRepaired = true;
        } catch {
          jobsRepaired = true;
        }
      }
      if (saved.length === 0) jobsRepaired = true;
    }
  }

  let jobs;
  let job;
  let plan;
  if (validPairs.length) {
    jobs = validPairs.map(p => p.job);
    job = jobs[0];
    plan = validPairs[0].plan;
  } else {
    job = defaultJob();
    jobs = [job];
    try {
      plan = planFor(job, machine);
    } catch {
      machine = defaultMachine();
      job = defaultJob();
      jobs = [job];
      plan = planFor(job, machine);
      machineRepaired = true;
    }
  }

  const theme = rawTheme === 'dark' || rawTheme === 'light' ? rawTheme : 'light';

  let bootNotice = null;
  const hadMachineIssue = machineCorrupt || machineRepaired;
  const hadJobsIssue = jobsCorrupt || jobsRepaired;
  if (hadMachineIssue && hadJobsIssue) {
    bootNotice = 'Saved machine and part data could not be read and were restored to safe defaults.';
  } else if (hadMachineIssue) {
    bootNotice = 'Saved machine settings were invalid and restored to safe defaults.';
  } else if (hadJobsIssue) {
    bootNotice = validPairs.length
      ? 'Some saved parts could not be loaded or were repaired.'
      : 'Saved parts could not be read; starting with a default part.';
  }

  let state = {
    jobs,
    job,
    machine,
    plan,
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
    bootNotice,
    refit: 0,
    theme,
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
      const now = Date.now();
      const merge = key && key === lastEdit.key && now - lastEdit.at < MERGE_MS;
      if (!merge) past = [...past.slice(-HISTORY), state.job];
      lastEdit = { key, at: now };
      future = [];
      show(next, extra);
    },
    /** Ends the current run of merged edits, for example when a drag stops. */
    settle() {
      lastEdit = { key: null, at: 0 };
    },
    undo() {
      if (!past.length) return;
      future = [state.job, ...future];
      const next = past[past.length - 1];
      past = past.slice(0, -1);
      show(next, { editing: stillThere(next, state.editing) });
    },
    redo() {
      if (!future.length) return;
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
      const next = sanitizeMachine({ ...state.machine, ...patch });
      const plan = planFor(state.proposal ?? state.job, next);
      saveLocal('machine', next);
      set({ machine: next, plan });
    },
    editHead(patch) {
      this.editMachine({ head: { ...state.machine.head, ...patch } });
    },
    setTheme(theme) {
      const next = theme === 'dark' || theme === 'light' ? theme : 'light';
      saveLocal('theme', next);
      set({ theme: next });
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
      if (!next) return;
      past = [];
      future = [];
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
      const beforeJob = state.job;
      if (!before.some(j => j.id === id)) return;
      const remaining = before.filter(j => j.id !== id);
      if (!remaining.length) {
        const fallback = defaultJob();
        const plan = planFor(fallback, state.machine);
        past = [];
        future = [];
        saveLocal('jobs', [fallback]);
        set({
          jobs: [fallback], job: fallback, plan,
          editing: null, adding: false, proposal: null, proposed: [],
        });
        this.toast('Part deleted', {
          label: 'Undo',
          run: () => {
            saveLocal('jobs', before);
            set({ jobs: before, job: beforeJob, plan: planFor(beforeJob, state.machine) });
          },
        });
        return;
      }
      const nextJob = state.job.id === id ? remaining[0] : state.job;
      saveLocal('jobs', remaining);
      if (nextJob !== state.job) {
        past = [];
        future = [];
        set({
          jobs: remaining, job: nextJob, plan: planFor(nextJob, state.machine),
          editing: null, adding: false, proposal: null, proposed: [],
        });
      } else {
        set({ jobs: remaining });
      }
      this.toast('Part deleted', {
        label: 'Undo',
        run: () => {
          saveLocal('jobs', before);
          set({ jobs: before });
        },
      });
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

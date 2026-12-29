/** Plays the 5-axis Starfire fiber-laser program: live X/Y/Z/A/B DRO, laser state, and timeline. */

import { useEffect, useMemo, useState } from 'preact/hooks';
import { sampleSteps } from '../engine/program.mjs';
import { clock, endName, openingName, toShown } from '../state/format.mjs';
import { SPEEDS } from '../state/player.mjs';
import { IconButton, Notice, Segmented } from './controls.mjs';
import { html, useStore } from './h.mjs';

const DOING = {
  travel: 'Moving clear',
  unwind: 'Unwinding rotary',
  probe: 'Seeking surface',
  lift: 'Lifting to pierce',
  tilt: 'Tilting B axis',
  pierce: 'Piercing',
  lower: 'Lowering to cut',
  cut: 'Cutting',
  retract: 'Lifting clear',
  untilt: 'Resetting B0',
};

export function usePlayer(player) {
  const [state, setState] = useState(player.get());
  useEffect(() => {
    setState(player.get());
    return player.subscribe(setState);
  }, [player]);
  return state;
}

function nameOf(cut, job) {
  if (cut.kind === 'end') return `${cut.source} end, ${endName(cut.type).toLowerCase()}`;
  const name = openingName(job.openings.find(o => o.id === cut.source)).toLowerCase();
  return cut.copies > 1 ? `${name} ${cut.copy + 1} of ${cut.copies}` : name;
}

export function SimulatePanel({ player }) {
  const [{ plan, machine }] = useStore();
  const { time, duration, playing, speed } = usePlayer(player);
  const { units } = machine;

  /** When the laser is active, one block per cut. */
  const blocks = useMemo(() => {
    const byCut = new Map();
    for (const step of plan.steps) {
      if (!step.laser) continue;
      const block = byCut.get(step.op) ?? { from: step.t0 };
      byCut.set(step.op, { ...block, to: step.t1 });
    }
    return [...byCut.values()];
  }, [plan]);

  if (!duration) return html`<div class="panel"><${Notice} level="info">There is nothing to cut yet. Give an end a cut, or add an opening.</${Notice}></div>`;

  const at = sampleSteps(plan.steps, time);
  const done = time >= duration;
  const cut = plan.cuts[at.step.op];
  const show = (mm, digits = units === 'in' ? 3 : 1) => toShown(mm, units).toFixed(digits);
  const axis = (name, unit, value) => html`<div><dt><span>${name}</span><span>${unit}</span></dt><dd>${value}</dd></div>`;

  return html`<div class="panel fixed">
    <dl class="window dro dro-5">
      ${axis('X', units, show(at.x))}
      ${axis('Y', units, show(at.y ?? 0))}
      ${axis('Z', units, show(at.h, units === 'in' ? 3 : 2))}
      ${machine.rotaryUnits === 'mm'
        ? axis(machine.rotaryWord, units, show((machine.rotaryReverse ? -at.a : at.a) * (Math.PI / 180) * plan.profile.maxRadius))
        : axis(machine.rotaryWord, 'deg', (machine.rotaryReverse ? -at.a : at.a).toFixed(1))}
      ${axis('B', 'deg', (at.b ?? 0).toFixed(1))}
    </dl>
    <div class="state" data-laser=${at.laser && !done ? 'on' : 'off'} data-torch=${at.laser && !done ? 'on' : 'off'}>
      <i /><b>${done ? 'Finished' : DOING[at.step.type]}</b><span>${done ? '' : nameOf(cut, plan.job)}</span>
      <time>${clock(time)} / ${clock(duration)}</time>
    </div>
    <div class="track">
      <svg class="blocks" viewBox=${`0 0 ${duration} 12`} preserveAspectRatio="none" aria-hidden="true">
        ${blocks.map(({ from, to }) => html`<rect x=${from} width=${to - from} height="12" />
          ${time > from && html`<rect class="past" x=${from} width=${Math.min(time, to) - from} height="12" />`}`)}
      </svg>
      <input type="range" min="0" max=${duration} step="0.01" value=${time} aria-label="Time in the program"
        aria-valuetext=${`${clock(time)} of ${clock(duration)}`}
        onInput=${e => { player.pause(); player.seek(Number(e.currentTarget.value)); }} />
    </div>
    <div class="transport">
      <${IconButton} icon="restart" label="Back to the start" onClick=${() => { player.pause(); player.seek(0); }} />
      <button type="button" class="button primary" onClick=${() => (playing ? player.pause() : player.play())}>
        ${playing ? 'Pause' : done ? 'Play again' : 'Play'}</button>
      <${Segmented} label="Speed" value=${speed} onChange=${player.setSpeed} options=${SPEEDS.map(v => ({ value: v, label: `${v}\u00d7` }))} />
    </div>
  </div>`;
}

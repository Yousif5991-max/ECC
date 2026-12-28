/** The stock: section, wall, length, material, and how fast to cut it. */

import { useEffect, useRef } from 'preact/hooks';
import { COMMON_SIZES } from '../engine/defaults.mjs';
import { processLimit, tubeLimit } from '../engine/limits.mjs';
import { ASSIST_GASES, MATERIALS, PROCESS_KINDS } from '../engine/materials.mjs';
import { bare } from '../state/format.mjs';
import { Choice, Notice, NumberField, Segmented } from './controls.mjs';
import { html, useStore } from './h.mjs';
import { SectionGlyph } from './icons.mjs';

const SHAPES = [['round', 'Round'], ['square', 'Square'], ['rect', 'Rectangular']];
const FIELDS = {
  round: [['od', 'Outside diameter']],
  square: [['width', 'Width'], ['corner', 'Corner radius']],
  rect: [['width', 'Width'], ['height', 'Height'], ['corner', 'Corner radius']],
};

export function TubePanel() {
  const [{ job, plan, machine }, store] = useStore();
  const { tube } = job;
  const chips = useRef(null);
  useEffect(() => {
    const on = chips.current.querySelector('[aria-pressed="true"]');
    if (on) chips.current.scrollLeft = on.offsetLeft - chips.current.offsetLeft - (chips.current.clientWidth - on.offsetWidth) / 2;
  }, [tube.shape]);
  const { units } = machine;
  const { process } = plan;
  const field = (key, label, more = {}) => {
    const [min, max] = tubeLimit(tube, key);
    return html`<${NumberField} key=${key} label=${label} value=${tube[key]} min=${min} max=${max} onChange=${v => store.editTube({ [key]: v })} ...${more} />`;
  };
  const setting = (key, label, more) => {
    const [min, max] = processLimit(key);
    return html`<${NumberField} label=${label} value=${process[key]} min=${min} max=${max}
      onChange=${v => store.edit(j => ({ ...j, process: { ...j.process, [key]: v } }), key)} ...${more} />`;
  };
  const same = size => Object.entries(size).every(([key, value]) => tube[key] === value);
  const sizeName = size => Object.values(size).map(v => bare(v, units)).join(' \u00d7 ');

  return html`<div class="panel">
    ${plan.checks.filter(c => c.source === 'tube').map(c => html`<${Notice} key=${c.text} level=${c.level}>${c.text}</${Notice}>`)}
    <${Segmented} tiles label="Tube shape" value=${tube.shape} onChange=${shape => store.editTube({ shape })}
      options=${SHAPES.map(([value, label]) => ({ value, label, glyph: html`<${SectionGlyph} shape=${value} />` }))} />
    <div class="chips" ref=${chips} role="group" aria-label="Common sizes"
      onFocusIn=${e => e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' })}>
      ${COMMON_SIZES[tube.shape].map(size => html`<button type="button" class="chip" key=${sizeName(size)} aria-pressed=${same(size)}
        onClick=${() => store.editTube(size)}>${sizeName(size)}</button>`)}
    </div>
    <div class="rows">
      ${FIELDS[tube.shape].map(([key, label]) => field(key, label))}
      ${field('wall', 'Wall', { step: 0.1 })}
      ${field('length', 'Length', { note: 'Tip to tip, after both end cuts', step: 5 })}
    </div>
    <${Choice} label="Material" value=${tube.material} onChange=${material => store.editTube({ material })}
      options=${Object.entries(MATERIALS).map(([value, m]) => ({ value, label: m.name }))} />
    <dl class="derived">
      <div><dt>Weight</dt><dd>${units === 'in' ? `${(plan.stats.weight * 2.20462).toFixed(2)} lb` : `${plan.stats.weight.toFixed(2)} kg`}</dd></div>
      <div><dt>Around</dt><dd>${bare(plan.profile.perimeter, units)} ${units}</dd></div>
      <div><dt>Inside</dt><dd>${bare(plan.profile.width - 2 * tube.wall, units)} ${units}</dd></div>
    </dl>
    <h2 class="sub">Cutting</h2>
    <${Choice} label="Process" value=${machine.processKind ?? 'plasma'}
      onChange=${processKind => store.editMachine({ processKind, head: { ...machine.head, capacitiveFollow: processKind === 'laser', touchOff: processKind === 'laser' ? false : machine.head.touchOff } })}
      options=${PROCESS_KINDS} />
    <p class="hint">${Object.keys(job.process).length
      ? html`You have changed these for this part. <button type="button" class="link" onClick=${() => store.edit({ process: {} })}>Use the starting values</button>`
      : machine.processKind === 'laser'
        ? 'Starting values for a 2 kW fiber laser tube cutter at this wall. Verify against your cut chart.'
        : 'Starting values for 45 A air plasma at this wall. Check them against your torch\u2019s cut chart.'}</p>
    ${machine.processKind === 'laser' && html`<${Choice} label="Assist gas" value=${plan.process.assistGas ?? 'N2'}
      onChange=${assistGas => store.edit({ process: { ...job.process, assistGas } })}
      options=${ASSIST_GASES.map(g => ({ value: g, label: g }))} />`}
    <div class="rows">
      ${setting('feed', 'Feed', { kind: 'rate', note: 'Along the metal' })}
      ${setting('kerf', 'Kerf width', { step: machine.processKind === 'laser' ? 0.02 : 0.1 })}
      ${setting('pierceDelay', 'Pierce delay', { kind: 'seconds' })}
      ${machine.processKind === 'laser' && html`<${NumberField} label="Laser power" kind="percent" value=${plan.process.laserPower ?? 85} min=${1} max=${100} step=${5}
        onChange=${laserPower => store.edit({ process: { ...job.process, laserPower } })} />`}
    </div>
  </div>`;
}

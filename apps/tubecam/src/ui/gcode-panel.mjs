/** The finished program: totals, problems, the code, and getting it to the machine. */

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { CONTROLLERS } from '../engine/gcode.mjs';
import { programFor } from '../engine/plan.mjs';
import { clock, length, plural } from '../state/format.mjs';
import { copyText, isInstalled, saveFile } from '../state/host.mjs';
import { Notice, Select } from './controls.mjs';
import { html, useStore } from './h.mjs';
import { Icon } from './icons.mjs';

const ROW = 20;
const PAD = 8;

/** Splits a line into comment, motion words, torch words and feed. */
function coloured(text) {
  if (text.startsWith('(')) return html`<span class="c">${text}</span>`;
  return text.split(/(\s+)/).map(word => {
    const kind = { G: 'g', M: 'm', F: 'f' }[word[0]];
    return kind ? html`<span class=${kind}>${word}</span>` : word;
  });
}

function Code({ lines, target }) {
  const box = useRef(null);
  const [span, setSpan] = useState({ from: 0, to: 30 });
  const measure = () => {
    const { scrollTop, clientHeight } = box.current;
    const from = Math.max(0, Math.floor(scrollTop / ROW) - 6);
    setSpan({ from, to: from + Math.ceil(clientHeight / ROW) + 12 });
  };
  useEffect(measure, [lines]);
  useEffect(() => {
    if (target >= 0) box.current.scrollTo({ top: target * ROW, behavior: 'smooth' });
  }, [target]);
  return html`<div class="window code" ref=${box} onScroll=${measure} tabindex="0" role="region" aria-label="Program">
    <div style=${`height: ${lines.length * ROW + PAD}px`}>
      ${lines.slice(span.from, span.to).map((l, i) => {
        const n = span.from + i;
        return html`<p key=${n} class=${n === target ? 'at' : null} style=${`top: ${n * ROW}px`} data-n=${n + 1}>${coloured(l.text)}</p>`;
      })}
    </div>
  </div>`;
}

export const fileName = (job, extension) => `${job.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'part'}.${extension}`;

export function GcodePanel() {
  const [{ plan, machine, codeAt }, store] = useStore();
  const { lines, extension } = useMemo(() => programFor(plan), [plan]);
  const text = () => `${lines.map(l => l.text).join('\n')}\n`;
  const errors = plan.checks.filter(c => c.level === 'error');
  const blocked = errors.length > 0 || plan.stats.pierces === 0;
  const name = fileName(plan.job, extension);
  const target = codeAt ? lines.findIndex(l => l.op >= 0 && plan.cuts[l.op].source === codeAt) : -1;

  const save = async () => {
    const result = await saveFile(name, text());
    const trouble = isInstalled ? 'The file could not be saved.' : 'This preview can\u2019t save files.';
    const where = isInstalled ? ' in Downloads/TubeCAM' : '';
    store.toast(result === 'saved' ? `Saved ${name}${where}` : `${trouble} Use Copy instead.`);
  };
  const copy = async () => store.toast(await copyText(text()) ? 'G-code copied' : 'Copying is blocked here.');

  return html`<div class="panel gcode">
    <dl class="stats">
      <div><dt>Run time</dt><dd>${clock(plan.stats.duration)}</dd></div>
      <div><dt>Cut length</dt><dd>${length(plan.stats.cutLength, machine.units)}</dd></div>
      <div><dt>Pierces</dt><dd>${plan.stats.pierces}</dd></div>
      <div><dt>Lines</dt><dd>${lines.length}</dd></div>
    </dl>
    ${plan.checks.map(c => html`<${Notice} key=${c.source + c.text} level=${c.level}
      onClick=${() => (c.source === 'machine' || c.source === 'head' ? store.set({ dialog: c.source }) : c.source === 'tube' ? store.go('tube') : store.openCut(c.source))}>${c.text}</${Notice}>`)}
    ${plan.stats.pierces === 0 && html`<${Notice} level="info">There is nothing to cut yet. Give an end a cut, or add an opening.</${Notice}>`}
    <${Code} lines=${lines} target=${target} />
    <${Select} inline label="Controller" value=${machine.controller}
      onChange=${controller => store.editMachine({ controller, rotaryWord: CONTROLLERS[controller].rotary })}
      options=${Object.entries(CONTROLLERS).map(([value, c]) => ({ value, label: c.name }))} />
    ${errors.length > 0 && html`<p class="hint">Fix ${plural(errors.length, 'problem')} before sending this to the machine.</p>`}
    <div class="actions">
      <button type="button" class="button" disabled=${blocked} onClick=${copy}><${Icon} name="copy" />Copy</button>
      <button type="button" class="button primary" disabled=${blocked} onClick=${save}><${Icon} name="save" />Save file</button>
    </div>
  </div>`;
}

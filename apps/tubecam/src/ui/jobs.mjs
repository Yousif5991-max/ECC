/** The list of parts: open, name, copy, start and delete. */

import { useId } from 'preact/hooks';
import { bare, tubeSummary } from '../state/format.mjs';
import { isStorageFallback } from '../state/host.mjs';
import { IconButton, Notice } from './controls.mjs';
import { html, useStore } from './h.mjs';
import { Icon } from './icons.mjs';

export function Jobs() {
  const [{ job, jobs, machine }, store] = useStore();
  const { units } = machine;
  const id = useId();
  return html`
    ${isStorageFallback() && html`<${Notice} level="warn">Local storage is unavailable here; parts are kept only for this session.</${Notice}>`}
    ${store.get().corruptStorage && html`<${Notice} level="warn">Some saved part data could not be loaded and was preserved without overwriting.</${Notice}>`} 
    <div class="field">
      <label for=${id}>Name of this part</label>
      <input id=${id} class="text-field" type="text" maxlength="60" value=${job.name}
        onChange=${e => store.edit({ name: e.currentTarget.value.trim() || 'Part' })} />
    </div>
    <div class="actions">
      <button type="button" class="button" onClick=${() => store.copyJob()}><${Icon} name="copy" />Duplicate</button>
      <button type="button" class="button primary" onClick=${() => store.newJob()}><${Icon} name="plus" />New part</button>
    </div>
    <h3>All parts</h3>
    <ul class="jobs">
      ${jobs.map(j => html`<li key=${j.id} aria-current=${j.id === job.id ? 'true' : undefined}>
        <button type="button" onClick=${() => store.openJob(j.id)}>
          <strong>${j.name}</strong><small>${tubeSummary(j.tube, units)} \u00d7 ${bare(j.tube.length, units)} ${units}</small>
        </button>
        ${j.id !== job.id && html`<${IconButton} icon="trash" label=${`Delete ${j.name}`} onClick=${() => store.removeJob(j.id)} />`}
      </li>`)}
    </ul>`;
}

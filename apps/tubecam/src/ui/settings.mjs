/** Machine, floating head, Claude and display settings. */

import { useId, useState } from 'preact/hooks';
import { CONTROLLERS } from '../engine/gcode.mjs';
import { STARFIRE_MODELS, defaultMachine } from '../engine/defaults.mjs';
import { bare } from '../state/format.mjs';
import { isInstalled, readSecret, writeSecret } from '../state/host.mjs';
import { Choice, Notice, NumberField, Segmented, Select, Switch } from './controls.mjs';
import { html, useStore } from './h.mjs';

const SECTIONS = [['machine', 'Machine'], ['head', 'Head'], ['ai', 'AI'], ['display', 'Display']];
export const isSettings = dialog => SECTIONS.some(([key]) => key === dialog);

function Machine() {
  const [{ machine }, store] = useStore();
  const set = patch => store.editMachine(patch);
  const field = (key, label, min, max, more) => html`<${NumberField} label=${label} value=${machine[key] ?? 0} min=${min} max=${max} onChange=${v => set({ [key]: v })} ...${more} />`;
  const post = CONTROLLERS[machine.controller];
  const word = machine.rotaryWord;
  const sf = { ...defaultMachine().starfire, ...machine.starfire };
  const setSf = patch => set({ starfire: { ...sf, ...patch } });
  return html`
    <${Select} label="Controller" value=${machine.controller} onChange=${controller => set({
      controller,
      rotaryWord: CONTROLLERS[controller].rotary,
      ...(controller === 'starfire' ? { starfire: { ...defaultMachine().starfire, ...machine.starfire } } : {}),
    })}
      options=${Object.entries(CONTROLLERS).map(([value, c]) => ({ value, label: c.name }))} />
    ${machine.controller === 'mach' && html`<${Choice} label="Dwell units (G4 P)" value=${machine.dwellUnits ?? 's'} onChange=${dwellUnits => set({ dwellUnits })}
      options=${[{ value: 's', label: 'Seconds' }, { value: 'ms', label: 'Milliseconds' }]} />`}
    ${machine.controller === 'starfire' && html`
      <h3>Starfire (SF-2100 / EIA)</h3>
      <${Select} label="Controller model" value=${sf.model} onChange=${model => setSf({ model })}
        options=${STARFIRE_MODELS.map(v => ({ value: v, label: v }))} />
      <${Choice} label="Feed mode" value=${sf.feedMode} onChange=${feedMode => setSf({ feedMode })}
        options=${[{ value: 'G94', label: 'G94 (units/min)' }, { value: 'G93', label: 'G93 (inverse time)' }]} />
      <${Choice} label="Pierce dwell" value=${sf.dwellMode} onChange=${dwellMode => setSf({ dwellMode })}
        options=${[{ value: 'G04P', label: 'G04 P' }, { value: 'G04X', label: 'G04 X' }, { value: 'internal', label: 'Internal (M07)' }]} />
      <${Choice} label="Program end" value=${sf.endCode} onChange=${endCode => setSf({ endCode })}
        options=${[{ value: 'M30', label: 'M30 (rewind)' }, { value: 'M02', label: 'M02 (end)' }]} />
      <div class="rows">
        <${Switch} label="Block numbers" note="Prefixes executable lines with N10, N20..." checked=${Boolean(sf.lineNumbers)} onChange=${lineNumbers => setSf({ lineNumbers })} />
        <${Switch} label="Cancel kerf compensation" note="Emits G40 in modal setup (software kerf is already applied)" checked=${sf.kerfCancel !== false} onChange=${kerfCancel => setSf({ kerfCancel })} />
      </div>`}
    <${Choice} label="Chuck is on the" value=${machine.chuck} onChange=${chuck => set({ chuck })} options=${[{ value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }]} />
    <div class="rows">
      ${field('chuckKeepOut', 'Chuck keep-out', 0, 500, { note: 'No cuts within this distance of the chuck end', step: 5 })}
    </div>
    <h3>Rotary axis</h3>
    <${Choice} label="Axis letter" value=${word} onChange=${rotaryWord => set({ rotaryWord })} options=${post.allowedRotaries.map(v => ({ value: v, label: v }))} />
    <${Choice} label="Axis counts in" value=${machine.rotaryUnits} onChange=${rotaryUnits => set({ rotaryUnits })}
      options=${[{ value: 'deg', label: 'Degrees' }, { value: 'mm', label: 'Distance at max radius (surface for round tubes)' }]} />
    <${Switch} label="Reverse direction" note=${`Turns ${word} the other way`} checked=${machine.rotaryReverse} onChange=${rotaryReverse => set({ rotaryReverse })} />
    <div class="rows">
      ${field('rotaryLimit', 'Rotary limit', 0, 36000, { kind: 'angle', note: 'Max rotary travel in degrees (0 = unlimited)', step: 90 })}
    </div>
    <${Switch} label="Unwind rotary between cuts" note="Returns rotary near 0° at safe height with torch off" checked=${Boolean(machine.unwindRotary)} onChange=${unwindRotary => set({ unwindRotary })} />
    <h3>Travel and speed</h3>
    <div class="rows">
      ${field('travelX', 'X travel', 100, 20000, { step: 50 })}
      ${field('rapidX', 'X rapid', 100, 60000, { kind: 'rate', step: 500 })}
      ${field('rapidA', `${word} rapid`, 90, 72000, { kind: 'turnRate' })}
      ${field('rapidZ', 'Z rapid', 100, 30000, { kind: 'rate', step: 500 })}
    </div>
    <h3>Leads</h3>
    <div class="rows">
      ${field('leadIn', 'Lead-in', 0, 30, { note: 'Pierces this far into the waste', step: 0.5 })}
      ${field('overcut', 'Overcut', 0, 30, { note: 'Runs past the start to close the cut', step: 0.5 })}
      ${field('leadOut', 'Lead-out', 0, 30, { note: 'Exits into waste after overcut (0 = off)', step: 0.5 })}
    </div>
    <h3>Torch &amp; THC (optional)</h3>
    <div class="rows">
      <label class="field"><span>Torch on code</span><input class="text-field mono" type="text" placeholder=${post.on} value=${machine.torchOn ?? ''} onInput=${e => set({ torchOn: e.currentTarget.value })} /></label>
      <label class="field"><span>Torch off code</span><input class="text-field mono" type="text" placeholder=${post.off} value=${machine.torchOff ?? ''} onInput=${e => set({ torchOff: e.currentTarget.value })} /></label>
      <label class="field"><span>THC / Arc-OK on</span><input class="text-field mono" type="text" placeholder="e.g. M62 P0" value=${machine.thcOn ?? ''} onInput=${e => set({ thcOn: e.currentTarget.value })} /></label>
      <label class="field"><span>THC off</span><input class="text-field mono" type="text" placeholder="e.g. M63 P0" value=${machine.thcOff ?? ''} onInput=${e => set({ thcOff: e.currentTarget.value })} /></label>
    </div>`;
}

/** One touch-off cycle in three steps, with this machine's own heights. */
function HeadFigure({ head, units }) {
  const metal = 128;
  const torch = (x, up, slip, lit) => html`<g transform=${`translate(${x} ${metal - up})`}>
    <path class="shell" d="M-9 -88H9V-34L6 -21H-6L-9 -34Z" />
    <path class="brass" d="M-6 -21H6L3 -2H-3Z" />
    <path class="slide" d=${`M9 ${-78 + slip}H22V${-48 + slip}H9Z`} />
    <path class="rail" d=${`M27 ${-104 + slip}V${-30 + slip}M22 ${-63 + slip}H27`} />
    ${lit && html`<path class="arc" d=${`M0 0V${up + 4}`} />`}
  </g>`;
  const height = (x, up, value) => html`<g>
    <path class="ext" d=${`M${x - 36} ${metal - up}H${x - 5}`} />
    <path class="dim" d=${`M${x - 30} ${metal - up}V${metal}M${x - 33} ${metal - up}h6M${x - 33} ${metal}h6`} />
    <text class="num" x=${x - 37} y=${metal - up / 2 - 1}>${value}</text></g>`;
  return html`<svg class="head-figure" viewBox="0 0 372 172" role="img" aria-label="The torch touches the tube, the head slides on until its switch trips, then the torch lifts to pierce height and lowers to cut height.">
    <path class="metal" d=${`M6 ${metal}H366V${metal + 12}H6Z`} />
    ${torch(76, 0, 12, false)}${torch(206, 28, 0, true)}${torch(330, 12, 0, true)}
    <path class="slide ghost" d=${`M85 ${metal - 78}H98V${metal - 48}H85Z`} />
    <path class="ext" d=${`M46 ${metal - 78}H85M46 ${metal - 66}H85`} />
    <path class="dim" d=${`M52 ${metal - 78}v12M49 ${metal - 78}h6M49 ${metal - 66}h6`} />
    <text class="num" x="45" y=${metal - 72}>${bare(head.switchTravel, units)}</text>
    ${height(206, 28, bare(head.pierceHeight, units))}${height(330, 12, bare(head.cutHeight, units))}
    ${[[76, 'Touch'], [206, 'Pierce'], [330, 'Cut']].map(([x, name], i) => html`<text class="step" x=${x} y="158">${i + 1}. ${name}</text>`)}
  </svg>`;
}

function Head() {
  const [{ machine }, store] = useStore();
  const { head, units } = machine;
  const set = patch => store.editHead(patch);
  const field = (key, label, min, max, more) => html`<${NumberField} label=${label} value=${head[key]} min=${min} max=${max} onChange=${v => set({ [key]: v })} ...${more} />`;
  const badPierce = head.pierceHeight < head.cutHeight;
  const badClear = head.clearance <= head.pierceHeight;
  return html`
    <${HeadFigure} head=${head} units=${units} />
    ${badPierce && html`<${Notice} level="error">Pierce height must be at least cut height.</${Notice}>`}
    ${badClear && html`<${Notice} level="error">Clearance must be greater than pierce height.</${Notice}>`}
    <div class="rows">
      <${Switch} label="Touch off before each pierce" note="Finds the tube even when it is bent or off centre" checked=${head.touchOff} onChange=${touchOff => set({ touchOff })} />
      ${head.touchOff && field('switchTravel', 'Switch travel', 0, 10, { note: 'How far the head floats before the switch trips', step: 0.1 })}
      ${head.touchOff && field('probeFeed', 'Touch-off speed', 50, 3000, { kind: 'rate', step: 50 })}
      ${head.touchOff && field('probeDistance', 'Search distance', 5, 300, { note: 'Stops with an alarm if nothing is found' })}
      ${field('pierceHeight', 'Pierce height', 0.5, 15, { step: 0.1 })}
      ${field('cutHeight', 'Cut height', 0.2, 10, { step: 0.1 })}
      ${field('plungeFeed', 'Pierce to cut speed', 50, 6000, { kind: 'rate' })}
      ${field('clearance', 'Clearance between cuts', 3, 150)}
      <${Switch} label="Follow the height of corners" note="For square and rectangular tube. Turn off if arc voltage controls Z." checked=${head.followHeight} onChange=${followHeight => set({ followHeight })} />
    </div>`;
}

function Assistant() {
  const [, store] = useStore();
  const id = useId();
  const [key, setKey] = useState(readSecret('claude'));
  const [shown, setShown] = useState(false);
  const saved = readSecret('claude');
  const save = value => {
    writeSecret('claude', value.trim());
    setKey(value.trim());
    store.toast(value ? 'API key saved' : 'API key removed');
  };
  return html`
    <p class="hint">Common requests are read on this device and need no key. Claude handles everything else. Each request sends the part\u2019s dimensions and what you typed, and is billed to your key.</p>
    <form class="field" onSubmit=${e => { e.preventDefault(); save(key); }}>
      <label for=${id}>Claude API key</label>
      <input id=${id} class="text-field mono" type=${shown ? 'text' : 'password'} autocomplete="off" autocapitalize="off" spellcheck=${false}
        placeholder="sk-ant-" value=${key} onInput=${e => setKey(e.currentTarget.value)} />
      <${Switch} label="Show the key" checked=${shown} onChange=${setShown} />
      <div class="actions">
        ${saved && html`<button type="button" class="button danger" onClick=${() => save('')}>Remove</button>`}
        <button type="submit" class="button primary" disabled=${!key.trim() || key.trim() === saved}>Save key</button>
      </div>
    </form>
    <${Notice} level="info">${isInstalled ? 'The key is kept in Android\u2019s encrypted storage.' : 'In this preview the key is kept only until you close the page.'}</${Notice}>`;
}

function Display() {
  const [{ theme, machine }, store] = useStore();
  return html`
    <${Choice} label="Units" value=${machine.units} onChange=${units => store.editMachine({ units })}
      options=${[{ value: 'mm', label: 'Millimetres' }, { value: 'in', label: 'Inches' }]} />
    <p class="hint">Used on screen and in the G-code.</p>
    <${Choice} label="Colours" value=${theme} onChange=${store.setTheme} options=${[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />`;
}

const BODIES = { machine: Machine, head: Head, ai: Assistant, display: Display };

export function Settings({ section }) {
  const [, store] = useStore();
  return html`
    <div class="sections"><${Segmented} label="Settings section" value=${section} onChange=${dialog => store.set({ dialog })}
      options=${SECTIONS.map(([value, label]) => ({ value, label }))} /></div>
    <${BODIES[section]} />`;
}

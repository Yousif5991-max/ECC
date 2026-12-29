/** Machine, floating head, AI service and display settings. */

import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { AiError, explain, listModels, normalEndpoint, PROVIDERS, testModels, wasStopped } from '../assistant/ai.mjs';
import { aiConfig, saveAiConfig } from '../assistant/config.mjs';
import { CONTROLLERS } from '../engine/gcode.mjs';
import { bare, plural } from '../state/format.mjs';
import { isInstalled } from '../state/host.mjs';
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
  return html`
    <${Select} label="Controller" value=${machine.controller} onChange=${controller => set({ controller, rotaryWord: CONTROLLERS[controller].rotary })}
      options=${Object.entries(CONTROLLERS).map(([value, c]) => ({ value, label: c.name }))} />
    ${machine.controller === 'mach' && html`<${Choice} label="Dwell units (G4 P)" value=${machine.dwellUnits ?? 's'} onChange=${dwellUnits => set({ dwellUnits })}
      options=${[{ value: 's', label: 'Seconds' }, { value: 'ms', label: 'Milliseconds' }]} />`}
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

const speed = ms => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

function Assistant() {
  const [, store] = useStore();
  const ids = { endpoint: useId(), key: useId() };
  const [config, setConfig] = useState(aiConfig);
  const [endpoint, setEndpoint] = useState(config.endpoint);
  const [key, setKey] = useState(config.key);
  const [shown, setShown] = useState(false);
  const [work, setWork] = useState(null);
  const running = useRef(null);
  useEffect(() => () => running.current?.abort(), []);

  const provider = PROVIDERS.find(p => p.id === config.provider) ?? PROVIDERS.at(-1);
  const plain = /^http:/i.test(normalEndpoint(endpoint));
  const keep = patch => setConfig(saveAiConfig(patch));

  /** Fetch the list of models, then try each one and keep those that answer. */
  const findModels = async (target = { endpoint: config.endpoint, key: config.key }) => {
    running.current?.abort();
    const stop = new AbortController();
    running.current = stop;
    try {
      setWork({ step: 'finding' });
      const all = await listModels(target, { signal: stop.signal });
      if (!all.length) throw new AiError('missing', 'The service lists no chat models.');
      setWork({ step: 'testing', done: 0, total: all.length });
      const { working, failed } = await testModels(target, all, {
        signal: stop.signal, onProgress: (done, total) => setWork({ step: 'testing', done, total }),
      });
      keep({ models: working, failed: failed.length, tested: Date.now() });
      const auth = failed.find(f => f.error === 'auth');
      setWork(working.length ? null : { step: 'failed', text: auth ? explain(auth) : 'No model answered. Check the key and the endpoint, then test again.' });
      store.toast(working.length ? `${plural(working.length, 'model')} answered` : 'No model answered');
    } catch (error) {
      setWork(wasStopped(error) ? null : { step: 'failed', text: explain(error) });
    } finally {
      if (running.current === stop) running.current = null;
    }
  };

  const save = event => {
    event.preventDefault();
    const target = { endpoint: normalEndpoint(endpoint), key: key.trim() };
    setEndpoint(target.endpoint);
    keep({ ...target, models: [], failed: 0, tested: 0 });
    findModels(target);
  };
  const choose = id => {
    keep({ provider: id, endpoint: PROVIDERS.find(p => p.id === id).endpoint || config.endpoint });
    setEndpoint(PROVIDERS.find(p => p.id === id).endpoint || endpoint);
  };
  const forget = () => {
    running.current?.abort();
    setKey('');
    keep({ key: '', models: [], failed: 0, tested: 0 });
    store.toast('API key removed');
  };

  return html`
    <p class="hint">Common requests are read on this device. Anything else goes to an AI service you choose: any service with an OpenAI-style API works. Each request sends the part\u2019s dimensions and what you typed, and is billed to your key.</p>
    <${Select} label="Service" value=${provider.id} onChange=${choose} options=${PROVIDERS.map(p => ({ value: p.id, label: p.name }))} />
    <form onSubmit=${save}>
      <div class="field">
        <label for=${ids.endpoint}>Endpoint</label>
        <input id=${ids.endpoint} class="text-field mono" type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck=${false}
          placeholder="https://api.example.com/v1" value=${endpoint} onInput=${e => setEndpoint(e.currentTarget.value)} />
      </div>
      <div class="field">
        <label for=${ids.key}>API key</label>
        <input id=${ids.key} class="text-field mono" type=${shown ? 'text' : 'password'} autocomplete="off" autocapitalize="off" spellcheck=${false}
          placeholder="Not needed for a local server" value=${key} onInput=${e => setKey(e.currentTarget.value)} />
        <${Switch} label="Show the key" checked=${shown} onChange=${setShown} />
      </div>
      ${plain && html`<${Notice} level="warn">This endpoint is not encrypted, so the key and your requests can be read on the network. Use it only on your own network.</${Notice}>`}
      <div class="actions">
        ${config.key && html`<button type="button" class="button danger" onClick=${forget}>Remove key</button>`}
        <button type="submit" class="button primary" disabled=${!normalEndpoint(endpoint) || Boolean(work && work.step !== 'failed')}>
          Save and find models</button>
      </div>
    </form>
    ${work?.step === 'finding' && html`<p class="waiting"><i />Fetching the list of models</p>`}
    ${work?.step === 'testing' && html`<p class="waiting"><i />Testing ${work.done} of ${plural(work.total, 'model')}
      <button type="button" class="button quiet" onClick=${() => running.current?.abort()}>Stop</button></p>`}
    ${work?.step === 'failed' && html`<${Notice} level="error">${work.text}</${Notice}>`}
    ${config.models.length > 0 && html`
      <h3>Models that answered</h3>
      <ul class="jobs models" role="radiogroup" aria-label="Model">
        ${config.models.map(m => html`<li key=${m.id} aria-current=${m.id === config.model ? 'true' : undefined}>
          <button type="button" role="radio" aria-checked=${m.id === config.model} onClick=${() => keep({ model: m.id })}>
            <strong class="mono">${m.id}</strong><small>Answered in ${speed(m.ms)}${m.json ? '' : ', without JSON mode'}</small>
          </button></li>`)}
      </ul>
      <p class="hint">${config.failed ? `${plural(config.failed, 'model')} did not answer and ${config.failed === 1 ? 'is' : 'are'} hidden. ` : ''}A model that stops answering leaves the list. Tested ${new Date(config.tested).toLocaleString()}.</p>`}
    ${config.tested > 0 && !work && html`<div class="actions"><button type="button" class="button" onClick=${() => findModels()}>Test again</button></div>`}
    <${Notice} level="info">${isInstalled ? 'The key is kept in Android\u2019s encrypted storage.' : 'In this preview the key is kept only until you close the page, and some services refuse requests from a web page. The Android app sends them itself.'}</${Notice}>`;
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

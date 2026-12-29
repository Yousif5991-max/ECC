/**
 * What the device provides. In the installed app these calls go to the Android
 * side through `TubeHost`; in a browser they fall back to what the page can do.
 * The API key only ever goes to Android's encrypted storage or stays in memory.
 */

/* global document */

const bridge = () => globalThis.TubeHost ?? null;
const memory = new Map();
let storageFallback = false;

export const isInstalled = Boolean(bridge());
export const isStorageFallback = () => storageFallback;

export function loadLocal(key, fallback) {
  try {
    const host = bridge();
    const text = host ? host.load(key) : globalThis.localStorage.getItem(`tubecam.${key}`);
    return text ? JSON.parse(text) : fallback;
  } catch {
    storageFallback = true;
    return memory.get(key) ?? fallback;
  }
}

/** Saves a value locally. Returns true if persisted, false if stored in memory fallback only. */
export function saveLocal(key, value) {
  memory.set(key, value);
  try {
    const host = bridge();
    const text = JSON.stringify(value);
    if (host) host.save(key, text);
    else globalThis.localStorage.setItem(`tubecam.${key}`, text);
    return true;
  } catch {
    storageFallback = true;
    return false;
  }
}

export const readSecret = name => {
  const host = bridge();
  return host ? host.readSecret(name) || '' : memory.get(`secret.${name}`) ?? '';
};

export function writeSecret(name, value) {
  const host = bridge();
  if (host) host.writeSecret(name, value);
  else memory.set(`secret.${name}`, value);
}

/** Resolves to 'saved', or 'unavailable' where the page may not write files. */
export async function saveFile(name, text) {
  const host = bridge();
  if (host) return host.saveFile(name, text) ? 'saved' : 'unavailable';
  // A page inside a sandboxed frame has no way to write a file.
  if (globalThis.origin === 'null' && globalThis.self !== globalThis.top) return 'unavailable';
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'saved';
}

const calls = new Map();
let lastCall = 0;

/** Android answers a `request` through here: status 0 with an error when nothing came back. */
globalThis.TubeHostReply = (id, status, text, error) => {
  const call = calls.get(id);
  if (!call) return;
  calls.delete(id);
  call.settle();
  if (status) call.resolve({ status, text });
  else call.reject(Object.assign(new Error(error || 'No answer'), { kind: /timeout/i.test(error) ? 'timeout' : 'network' }));
};

const stopped = () => new DOMException('Stopped', 'AbortError');

/**
 * An HTTP request, resolving to { status, text }. The installed app sends it from
 * Android, so services that refuse requests from web pages still answer. Rejects
 * with an AbortError when stopped, or an error whose kind is timeout or network.
 */
export function request({ url, method = 'GET', headers = {}, body, timeout = 60_000, signal }) {
  const host = bridge();
  if (signal?.aborted) return Promise.reject(stopped());
  if (host?.request) {
    return new Promise((resolve, reject) => {
      const id = ++lastCall;
      const abort = () => {
        calls.delete(id);
        host.cancel(id);
        reject(stopped());
      };
      signal?.addEventListener('abort', abort, { once: true });
      calls.set(id, { resolve, reject, settle: () => signal?.removeEventListener('abort', abort) });
      host.request(id, url, method, JSON.stringify(headers), body ?? '', timeout);
    });
  }
  const timer = AbortSignal.timeout(timeout);
  const both = signal ? AbortSignal.any([signal, timer]) : timer;
  return fetch(url, { method, headers, body, signal: both })
    .then(async response => ({ status: response.status, text: await response.text() }))
    .catch(error => {
      if (signal?.aborted) throw stopped();
      if (timer.aborted) throw Object.assign(new Error('No answer in time'), { kind: 'timeout' });
      throw Object.assign(new Error(error.message || 'Could not connect'), { kind: 'network' });
    });
}

export async function copyText(text) {
  const host = bridge();
  if (host?.copy) return host.copy(text);
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.cssText = 'position:fixed;opacity:0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

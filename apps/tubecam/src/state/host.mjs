/**
 * What the device provides. In the installed app these calls go to the Android
 * side through `TubeHost`; in a browser they fall back to what the page can do.
 * The API key only ever goes to Android's encrypted storage or stays in memory.
 */

/* global document */

const native = globalThis.TubeHost;
const memory = new Map();

export const isInstalled = Boolean(native);

export function loadLocal(key, fallback) {
  try {
    const text = native ? native.load(key) : globalThis.localStorage.getItem(`tubecam.${key}`);
    return text ? JSON.parse(text) : fallback;
  } catch {
    return memory.get(key) ?? fallback;
  }
}

export function saveLocal(key, value) {
  memory.set(key, value);
  try {
    const text = JSON.stringify(value);
    if (native) native.save(key, text);
    else globalThis.localStorage.setItem(`tubecam.${key}`, text);
  } catch {
    // Storage can be blocked in a sandboxed page; the session keeps its copy.
  }
}

export const readSecret = name => (native ? native.readSecret(name) || '' : memory.get(`secret.${name}`) ?? '');

export function writeSecret(name, value) {
  if (native) native.writeSecret(name, value);
  else memory.set(`secret.${name}`, value);
}

/** Resolves to 'saved', or 'unavailable' where the page may not write files. */
export async function saveFile(name, text) {
  if (native) return native.saveFile(name, text) ? 'saved' : 'unavailable';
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

export async function copyText(text) {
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

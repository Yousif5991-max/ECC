/** The AI client against a fake OpenAI-style service: listing, testing, asking and falling back. */

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';

import { askAi, explain, listModels, normalEndpoint, readJson, testModels, toOps } from '../src/assistant/ai.mjs';
import { aiConfig, aiReady, dropModel, saveAiConfig } from '../src/assistant/config.mjs';
import { defaultJob } from '../src/engine/defaults.mjs';
import { saveLocal } from '../src/state/host.mjs';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  saveLocal('ai', {});
});

/** Serves `routes[model]` for chat calls and `models` for the list; records every call. */
function fakeService({ models = [], routes = {} }) {
  const calls = [];
  globalThis.fetch = async (url, { method, headers, body, signal }) => {
    const sent = body ? JSON.parse(body) : null;
    calls.push({ url, method, headers, body: sent });
    const reply = (status, data) => new Response(typeof data === 'string' ? data : JSON.stringify(data), { status });
    if (url.endsWith('/models')) return reply(200, { data: models.map(id => ({ id })) });
    const route = routes[sent.model];
    if (!route) return reply(404, { error: { message: 'model not found' } });
    const answer = await route(sent, signal);
    if (typeof answer === 'number') return reply(answer, { error: { message: `status ${answer}` } });
    return reply(200, { choices: [{ message: { content: answer }, finish_reason: 'stop' }] });
  };
  return calls;
}

const CONFIG = { endpoint: 'https://ai.test/v1', key: 'sk-test' };
const OK = () => '{"ok":true}';
const never = (_, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));

test('endpoints are accepted the way people paste them', () => {
  assert.equal(normalEndpoint(' api.openai.com/v1/ '), 'https://api.openai.com/v1');
  assert.equal(normalEndpoint('https://x.test/v1/chat/completions'), 'https://x.test/v1');
  assert.equal(normalEndpoint('http://192.168.1.10:11434/v1/models'), 'http://192.168.1.10:11434/v1');
});

test('the model list keeps chat models only and sends the key', async () => {
  const calls = fakeService({ models: ['gpt-x', 'text-embedding-3', 'whisper-1', 'models/gemini-y', 'dall-e-3', 'gpt-x'] });
  assert.deepEqual(await listModels(CONFIG), ['gemini-y', 'gpt-x']);
  assert.equal(calls[0].url, 'https://ai.test/v1/models');
  assert.equal(calls[0].headers.authorization, 'Bearer sk-test');
});

test('testing keeps only models that answer, fastest first, and notes JSON mode', async () => {
  const slow = () => new Promise(resolve => setTimeout(() => resolve('{"ok":true}'), 30));
  fakeService({
    routes: {
      fast: OK,
      slow,
      'no-json-mode': sent => (sent.response_format ? 400 : 'Sure! ```json\n{"ok": true}\n```'),
      broken: () => 500,
      chatty: () => 'I am a helpful assistant.',
    },
  });
  const seen = [];
  const { working, failed } = await testModels(CONFIG, ['slow', 'fast', 'no-json-mode', 'broken', 'chatty', 'gone'], {
    onProgress: (done, total) => seen.push(`${done}/${total}`),
  });
  assert.deepEqual(working.map(m => m.id).sort(), ['fast', 'no-json-mode', 'slow']);
  assert.equal(working.at(-1).id, 'slow');
  assert.equal(working.find(m => m.id === 'no-json-mode').json, false);
  assert.equal(working.find(m => m.id === 'fast').json, true);
  assert.deepEqual(failed.map(f => [f.id, f.error]).sort(), [['broken', 'server'], ['chatty', 'unreadable'], ['gone', 'missing']]);
  assert.equal(seen.at(-1), '6/6');
});

test('stopping a test run stops it', async () => {
  fakeService({ routes: { hangs: never } });
  const stop = new AbortController();
  const run = testModels(CONFIG, ['hangs'], { signal: stop.signal });
  stop.abort();
  await assert.rejects(run, { name: 'AbortError' });
});

test('a request becomes operations, and a model that fails hands over to the next', async () => {
  const answer = JSON.stringify({ reply: 'Both ends at 30.', ops: [{ op: 'end', target: 'left', type: '', set: { type: 'miter', angle: '30' } }, { op: 'explode' }] });
  const calls = fakeService({ routes: { first: () => 503, second: () => answer } });
  const failed = [];
  const result = await askAi({
    config: { ...CONFIG, model: 'first', models: [{ id: 'first', ms: 100, json: true }, { id: 'second', ms: 200, json: false }] },
    request: 'cut both ends at 30', earlier: [], job: defaultJob(), checks: [], units: 'mm',
    onFail: (model, error) => failed.push([model, error.kind]),
  });
  assert.equal(result.model, 'second');
  assert.equal(result.reply, 'Both ends at 30.');
  assert.deepEqual(result.ops, [{ op: 'end', target: 'left', type: '', set: { type: 'miter', angle: 30 } }]);
  assert.deepEqual(failed, [['first', 'server']]);
  assert.equal(calls[0].body.response_format.type, 'json_object');
  assert.equal(calls[1].body.response_format, undefined);
  assert.match(calls[1].body.messages[1].content, /<request>cut both ends at 30<\/request>/);
});

test('a key that is refused is not tried on other models', async () => {
  const calls = fakeService({ routes: { a: () => 401, b: OK } });
  const config = { ...CONFIG, model: 'a', models: [{ id: 'a', ms: 1 }, { id: 'b', ms: 2 }] };
  await assert.rejects(askAi({ config, request: 'x', earlier: [], job: defaultJob(), checks: [], units: 'mm' }), { kind: 'auth' });
  assert.equal(calls.length, 1);
  assert.match(explain({ kind: 'auth' }), /API key/);
});

test('settings keep the chosen model among those that answer, and drop one that stops', () => {
  assert.equal(aiReady(), false);
  saveAiConfig({ ...CONFIG, models: [{ id: 'a', ms: 1 }, { id: 'b', ms: 2 }] });
  assert.equal(aiConfig().model, 'a');
  assert.equal(aiConfig().key, 'sk-test');
  assert.equal(aiReady(), true);
  saveAiConfig({ model: 'b' });
  dropModel('b', { kind: 'limit' });
  assert.equal(aiConfig().model, 'b', 'a rate limit is not a reason to drop a model');
  dropModel('b', { kind: 'timeout' });
  assert.deepEqual(aiConfig().models.map(m => m.id), ['a']);
  assert.equal(aiConfig().model, 'a');
  assert.equal(aiConfig().failed, 1);
});

test('replies are read with or without fences, and odd shapes are held to operations', () => {
  assert.deepEqual(readJson('Here you go:\n```json\n{"reply":"ok","ops":[]}\n```'), { reply: 'ok', ops: [] });
  assert.throws(() => readJson('no json here'), { kind: 'unreadable' });
  assert.deepEqual(toOps([{ op: 'tube', numbers: [{ name: 'length', value: 500 }], words: [{ name: 'material', value: 'stainless' }] }]),
    [{ op: 'tube', target: '', type: '', set: { length: 500, material: 'stainless' } }]);
  assert.deepEqual(toOps('nonsense'), []);
});

test('inside the Android app, requests go through TubeHost and can be stopped', async () => {
  const sent = [];
  const cancelled = [];
  globalThis.TubeHost = {
    request(id, url, method, headers, body, timeout) {
      sent.push({ id, url, method, headers: JSON.parse(headers), body, timeout });
      if (url.endsWith('/models')) setTimeout(() => globalThis.TubeHostReply(id, 200, '{"data":[{"id":"m1"}]}', ''));
      else if (url.includes('slow')) return;
      else setTimeout(() => globalThis.TubeHostReply(id, 0, '', 'timeout'));
    },
    cancel: id => cancelled.push(id),
  };
  try {
    assert.deepEqual(await listModels(CONFIG), ['m1']);
    assert.equal(sent[0].method, 'GET');
    assert.equal(sent[0].headers.authorization, 'Bearer sk-test');

    const { failed } = await testModels(CONFIG, ['m2']);
    assert.equal(failed[0].error, 'timeout');

    const stop = new AbortController();
    const run = listModels({ ...CONFIG, endpoint: 'https://slow.test/v1' }, { signal: stop.signal });
    stop.abort();
    await assert.rejects(run, { name: 'AbortError' });
    assert.deepEqual(cancelled, [sent.at(-1).id]);
  } finally {
    delete globalThis.TubeHost;
  }
});

/**
 * Which AI service to use. The key goes to secret storage; the endpoint and the
 * models that answered when last tested are kept with the other settings.
 */

import { loadLocal, readSecret, saveLocal, writeSecret } from '../state/host.mjs';
import { DROP } from './ai.mjs';

const BLANK = { provider: 'openai', endpoint: 'https://api.openai.com/v1', model: '', models: [], failed: 0, tested: 0 };

export const aiConfig = () => ({ ...BLANK, ...loadLocal('ai', {}), key: readSecret('ai') });

/** Saves any of provider, endpoint, model, models, failed, tested and key. */
export function saveAiConfig({ key, ...rest }) {
  const { key: _key, ...now } = aiConfig();
  const next = { ...now, ...rest };
  // The chosen model has to be one that answered.
  if (!next.models.some(m => m.id === next.model)) next.model = next.models[0]?.id ?? '';
  saveLocal('ai', next);
  if (key !== undefined) writeSecret('ai', key);
  return { ...next, key: readSecret('ai') };
}

/** True once there is a model to send requests to. */
export const aiReady = () => {
  const { endpoint, model } = aiConfig();
  return Boolean(endpoint && model);
};

/** Keeps only models that answer: one that is gone or stops answering leaves the list. */
export function dropModel(id, error) {
  if (!DROP.has(error?.kind)) return;
  const { models, failed } = aiConfig();
  if (models.some(m => m.id === id)) saveAiConfig({ models: models.filter(m => m.id !== id), failed: failed + 1 });
}

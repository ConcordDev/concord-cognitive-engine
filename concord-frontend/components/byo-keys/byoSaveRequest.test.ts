import { describe, it, expect } from 'vitest';
import { buildSaveRequest, saveFailureMessage } from './byoSaveRequest';

const form = (o: Partial<{ provider: string; modelId: string; apiKey: string; baseUrl: string }>) => ({
  provider: 'openai', modelId: '', apiKey: '', baseUrl: '', ...o,
});
const custom = { id: 'custom_openai', needsBaseUrl: true, needsModel: true };
const local = { id: 'local_openai', needsBaseUrl: true, needsModel: true, keyOptional: true };
const KEY = ['sk', 'test', 'abcdefgh1234'].join('-');

describe('buildSaveRequest', () => {
  it('sends baseUrl only for endpoint providers', () => {
    const r = buildSaveRequest('conscious', form({ provider: 'custom_openai', modelId: 'm', apiKey: KEY, baseUrl: 'https://h/v1' }), custom, undefined);
    expect(r).toEqual({ ok: true, input: { slot: 'conscious', provider: 'custom_openai', modelId: 'm', apiKey: KEY, baseUrl: 'https://h/v1' } });
    const o = buildSaveRequest('conscious', form({ apiKey: KEY, baseUrl: 'https://ignored' }), { id: 'openai' }, undefined);
    expect(o.ok && 'baseUrl' in o.input).toBe(false);
  });

  it('requires an https endpoint and a model for endpoint providers', () => {
    expect(buildSaveRequest('c', form({ provider: 'custom_openai', modelId: 'm', apiKey: KEY }), custom, undefined).ok).toBe(false);
    expect(buildSaveRequest('c', form({ provider: 'custom_openai', modelId: 'm', apiKey: KEY, baseUrl: 'http://h' }), custom, undefined).ok).toBe(false);
    expect(buildSaveRequest('c', form({ provider: 'custom_openai', apiKey: KEY, baseUrl: 'https://h' }), custom, undefined).ok).toBe(false);
  });

  it('allows a blank key for local_openai and for a model-only change, not for a new destination', () => {
    expect(buildSaveRequest('c', form({ provider: 'local_openai', modelId: 'llama', baseUrl: 'https://h/v1' }), local, undefined).ok).toBe(true);
    expect(buildSaveRequest('c', form({ modelId: 'gpt-4o' }), { id: 'openai' }, { provider: 'openai' }).ok).toBe(true);
    expect(buildSaveRequest('c', form({ provider: 'deepseek' }), { id: 'deepseek' }, { provider: 'openai' }).ok).toBe(false);
    expect(buildSaveRequest('c', form({ provider: 'custom_openai', modelId: 'm', baseUrl: 'https://other/v1' }), custom, { provider: 'custom_openai', base_url: 'https://h/v1' }).ok).toBe(false);
  });
});

describe('saveFailureMessage', () => {
  it('words a rejected key with the provider status only', () => {
    expect(saveFailureMessage({ reason: 'key_validation_failed', error: 'deepseek_401' }))
      .toBe('The provider did not accept this key, so it was not saved. (deepseek 401)');
    expect(saveFailureMessage({ reason: 'base_url_blocked' })).toMatch(/public https address/);
  });
});

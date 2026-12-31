import { describe, expect, it } from 'vitest';
import { getLensManifest } from '@/lib/lenses/manifest';
import { LENS_REGISTRY } from '@/lib/lens-registry';
import { SHELF, parentApp } from '@/lib/shell/shelf';

// Bot Builder and Local Business ship as pages inside existing shelf apps,
// keeping the owner's 83-app list intact. Their manifests must name the
// real server macro domains, not phantom lens.* macros.
describe('bot-builder + local-business wiring', () => {
  it('places each page under exactly one shelf app', () => {
    expect(SHELF).toHaveLength(83);
    expect(parentApp('bot-builder')?.id).toBe('agents');
    expect(parentApp('local-business')?.id).toBe('retail');
  });

  it('registers both pages with working addresses', () => {
    const byId = new Map(LENS_REGISTRY.map((l) => [l.id, l]));
    expect(byId.get('bot-builder')?.path).toBe('/lenses/bot-builder');
    expect(byId.get('local-business')?.path).toBe('/lenses/local-business');
  });

  it('manifests name the real macro domains and claim no export', () => {
    expect(getLensManifest('bot-builder')?.macros).toEqual({
      list: 'bot_builder.list',
      get: 'bot_builder.list', // the list already returns each bot in full
      create: 'bot_builder.save',
      delete: 'bot_builder.remove',
      run: 'bot_builder.preview-answer',
    });
    expect(getLensManifest('local-business')?.macros).toEqual({
      list: 'local_business.mine',
      get: 'local_business.get',
      create: 'local_business.save',
      delete: 'local_business.remove',
    });
    expect(getLensManifest('bot-builder')?.exports).toEqual([]);
    expect(getLensManifest('local-business')?.exports).toEqual([]);
  });
});

// FIX-byo-keys-014 — Escape closes the model picker (Path B: the bespoke
// overlay never opted into the shared overlay-keyboard layer) and the inline
// add/edit form (Path C: no overlay exists, so the form closes itself).
// The shared layer is installed explicitly here because jsdom renders no
// AppShell; in the product AppShell installs it once at mount.
// useLensCommand is stubbed per the established page-test precedent — the
// view-switch shortcuts are orthogonal to Escape.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';

vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_domain: string, name: string) => {
    if (name === 'provider_models') {
      return {
        data: {
          ok: true,
          result: {
            source: 'openrouter',
            models: [
              { id: 'gpt-4o', fullId: 'openai/gpt-4o', name: 'GPT-4o', contextLength: 128000, promptUsdPerM: 5, completionUsdPerM: 15, modality: 'text' },
              { id: 'claude-sonnet-4', fullId: 'anthropic/claude-sonnet-4', name: 'Claude Sonnet 4', contextLength: 200000, promptUsdPerM: 3, completionUsdPerM: 15, modality: 'text' },
            ],
          },
        },
      };
    }
    if (name === 'get_brain_mode') {
      return { data: { ok: true, result: { brainMode: 'high_power', brainModeSetAt: null, highPowerAllowed: true } } };
    }
    return { data: { ok: true, result: {} } };
  }),
}));

import { ModelPickerModal } from '@/components/byo-keys/ModelPickerModal';
import { installOverlayKeyboard } from '@/lib/a11y/overlay-keyboard';
import ByoKeysLens from '@/app/lenses/byo-keys/page';

const OVERRIDES = [
  { slot: 'conscious', provider: 'anthropic', model_id: 'claude-sonnet-4', key_preview: 'sk-ant-…abcd', active: 1, last_used_at: null },
];
const PROVIDERS = [
  { id: 'anthropic', name: 'Anthropic', defaultModels: { conscious: 'claude-sonnet-4' }, keyFormat: 'sk-ant-…', needsModel: true },
];

function installFetch() {
  return vi.fn(async (url: string, opts?: { body?: string }) => {
    if (String(url).includes('/api/brain/status')) {
      return { ok: true, json: async () => ({ brains: {} }) };
    }
    if (String(url).includes('/api/lens/run')) {
      const body = JSON.parse(opts?.body || '{}');
      if (body.name === 'list') {
        return { ok: true, json: async () => ({ result: { ok: true, overrides: OVERRIDES } }) };
      }
      if (body.name === 'available_providers') {
        return { ok: true, json: async () => ({ result: { ok: true, providers: PROVIDERS } }) };
      }
      return { ok: true, json: async () => ({ result: { ok: true } }) };
    }
    return { ok: false, json: async () => ({}) };
  });
}

describe('FIX-byo-keys-014 model picker (Path B)', () => {
  let uninstall: () => void;
  beforeEach(() => {
    uninstall = installOverlayKeyboard();
  });
  afterEach(() => {
    uninstall();
  });

  it('opts into the shared layer: role=dialog, aria-modal, labelled title, recognised Close control', async () => {
    render(
      <ModelPickerModal slot="conscious" provider="anthropic" currentModel="claude-sonnet-4" onClose={() => {}} onSaved={() => {}} />,
    );
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const titleId = dialog.getAttribute('aria-labelledby');
    expect(titleId).toBeTruthy();
    expect(document.getElementById(titleId!)).toHaveTextContent('Pick a model');
    const close = within(dialog).getByRole('button', { name: 'Close' });
    expect(close).toHaveAttribute('data-overlay-close');
    // The model list loads through the mocked lensRun (the button shows
    // the model id, lowercase).
    expect(await screen.findByText('gpt-4o')).toBeInTheDocument();
  });

  it('Escape closes the picker via the shared layer', async () => {
    const onClose = vi.fn();
    render(
      <ModelPickerModal slot="conscious" provider="anthropic" currentModel="claude-sonnet-4" onClose={onClose} onSaved={() => {}} />,
    );
    const filter = await screen.findByLabelText('Filter models');
    fireEvent.keyDown(filter, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Tab wraps inside the dialog instead of leaving it', async () => {
    render(
      <ModelPickerModal slot="conscious" provider="anthropic" currentModel="claude-sonnet-4" onClose={() => {}} onSaved={() => {}} />,
    );
    const dialog = await screen.findByRole('dialog');
    const modelButtons = await screen.findAllByRole('button', { name: /gpt-4o|claude-sonnet-4/i });
    const last = modelButtons[modelButtons.length - 1];
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    // Wrap: focus returns to the first focusable control in the dialog.
    const close = within(dialog).getByRole('button', { name: 'Close' });
    expect(document.activeElement).toBe(close);
    // Shift+Tab from the first control wraps to the last.
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });
});

describe('FIX-byo-keys-014 inline add/edit form (Path C)', () => {
  let uninstall: () => void;
  beforeEach(() => {
    uninstall = installOverlayKeyboard();
    vi.stubGlobal('fetch', installFetch());
  });
  afterEach(() => {
    uninstall();
    vi.unstubAllGlobals();
  });

  it('Escape closes the inline add form', async () => {
    render(<ByoKeysLens />);
    const list = await screen.findByTestId('byo-keys-slot-list');
    const utility = within(list).getByText('Utility (lens actions, quick tasks)').closest('li')!;
    fireEvent.click(within(utility).getByRole('button', { name: 'add key' }));
    const apiKey = await within(utility).findByLabelText('API key');
    expect(apiKey).toBeInTheDocument();
    fireEvent.keyDown(apiKey, { key: 'Escape' });
    expect(within(utility).queryByLabelText('API key')).toBeNull();
    expect(within(utility).getByRole('button', { name: 'add key' })).toBeInTheDocument();
  });

  it('a non-Escape key does not close the form (guard)', async () => {
    render(<ByoKeysLens />);
    const list = await screen.findByTestId('byo-keys-slot-list');
    const utility = within(list).getByText('Utility (lens actions, quick tasks)').closest('li')!;
    fireEvent.click(within(utility).getByRole('button', { name: 'add key' }));
    const apiKey = await within(utility).findByLabelText('API key');
    fireEvent.keyDown(apiKey, { key: 'Enter' });
    expect(within(utility).getByLabelText('API key')).toBeInTheDocument();
  });

  it('Escape with the picker open closes only the picker, then the form', async () => {
    render(<ByoKeysLens />);
    const list = await screen.findByTestId('byo-keys-slot-list');
    const conscious = within(list).getByText(/Conscious \(chat/).closest('li')!;
    fireEvent.click(await within(conscious).findByRole('button', { name: 'edit' }));
    const apiKey = await within(conscious).findByLabelText('API key');
    fireEvent.click(within(conscious).getByRole('button', { name: 'model' }));
    const dialog = await screen.findByRole('dialog');
    const filter = within(dialog).getByLabelText('Filter models');
    // First Escape: the picker closes, the form stays open.
    fireEvent.keyDown(filter, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(conscious).getByLabelText('API key')).toBeInTheDocument();
    // Second Escape: the form closes.
    fireEvent.keyDown(apiKey, { key: 'Escape' });
    expect(within(conscious).queryByLabelText('API key')).toBeNull();
    expect(within(conscious).getByRole('button', { name: 'edit' })).toBeInTheDocument();
  });
});

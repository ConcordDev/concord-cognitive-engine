// FIX-art-005: three canvas controls in the Art lens's Colour panel have
// no accessible name in the full control list (accessibility tree), in both
// methods of the Dec 7 walk — so a screen reader (and the Dec 7 checker's
// tree) sees bare "combobox" / "slider" / "textbox" with no name:
//
//   1. the Color harmony scheme dropdown (value "Analogous") in
//      ArtPalettesPanel — a bare <select> with no label;
//   2. the Color mixer slider (value 0.5) in ArtPalettesPanel — a bare
//      <input type="range"> with no label;
//   3. the base-colour hex textbox (value "#3498db") in PaletteWorkshop —
//      it sits SECOND inside the "Base color" <label>, which names only
//      the first control (the colour swatch), so the textbox gets nothing.
//
// The cure gives each an aria-label: "Color harmony scheme", "Color mix
// ratio", "Base color hex". The "Harmony" and "Count" controls are already
// named by their wrapping labels; they are asserted here as guards so the
// cure cannot silently break them.
//
// Red-first: before the cure the three new-name assertions fail (the
// controls are unnamed) and the two guard assertions pass.
//
// The Dec 7 walk also noted all three ARE keyboard-focusable with a
// visible orange focus ring — only the names are missing — so the cure
// touches names only and changes no focus behaviour.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
  apiHelpers: { lens: { runDomain: vi.fn() } },
}));

import { ArtPalettesPanel } from '@/components/art/ArtPalettesPanel';
import { PaletteWorkshop } from '@/components/art/PaletteWorkshop';

function mountPalettes() {
  return render(<ArtPalettesPanel />);
}

function mountWorkshop() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <PaletteWorkshop />
    </QueryClientProvider>,
  );
}

describe('art-005 colour-panel accessible names', () => {
  beforeEach(() => {
    lensRunMock.mockReset();
    lensRunMock.mockImplementation((_domain: string, name: string) => {
      if (name === 'palette-list') return Promise.resolve({ data: { ok: true, result: { palettes: [] } } });
      return Promise.resolve({ data: { ok: false, error: 'unmocked: ' + name } });
    });
  });
  afterEach(() => cleanup());

  it('names the Color harmony scheme dropdown', () => {
    mountPalettes();
    expect(screen.getByRole('combobox', { name: 'Color harmony scheme' })).toBeInTheDocument();
  });

  it('names the Color mixer slider', () => {
    mountPalettes();
    expect(screen.getByRole('slider', { name: 'Color mix ratio' })).toBeInTheDocument();
  });

  it('names the base-colour hex textbox', () => {
    mountWorkshop();
    expect(screen.getByRole('textbox', { name: 'Base color hex' })).toBeInTheDocument();
  });

  it('keeps the Harmony dropdown named', () => {
    mountWorkshop();
    expect(screen.getByRole('combobox', { name: 'Harmony' })).toBeInTheDocument();
  });

  it('keeps the Count spinbutton named', () => {
    mountWorkshop();
    expect(screen.getByRole('spinbutton', { name: 'Count' })).toBeInTheDocument();
  });
});

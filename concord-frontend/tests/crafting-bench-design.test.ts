// Crafting/blueprints — full DTU spec, not title alone (generation audit item 4)
//
// putOnBench used to build the spec from the name alone:
// pieceDesignBody(name) -> { name, output_type: 'piece', output_subtype: 'piece' }.
// The create form now collects the piece's full spec (kind, enchantments,
// constraints) and pieceDesignBody carries it into the spec sent to
// POST /api/crafting/design, so the recipe DTU holds a real design.
//
// The one-arg call is unchanged — a new bench that picks no kind keeps the
// no-skill-gate, no-invented-materials 'piece' path. These tests pin both.

import { describe, expect, it } from 'vitest';
import {
  CRAFTING_ENCHANTMENTS,
  CRAFTING_OUTPUT_SUBTYPES,
  pieceDesignBody,
} from '@/components/crafting/bench';

describe('pieceDesignBody (generation audit item 4)', () => {
  it('name alone still returns the name-only piece spec', () => {
    expect(pieceDesignBody('Bench hook')).toEqual({
      name: 'Bench hook',
      spec: { name: 'Bench hook', output_type: 'piece', output_subtype: 'piece' },
    });
  });

  it('carries a chosen kind into the spec', () => {
    const body = pieceDesignBody('Iron Sword', { outputSubtype: 'sword' });
    expect(body.spec.output_type).toBe('sword');
    expect(body.spec.output_subtype).toBe('sword');
    expect(body.spec.name).toBe('Iron Sword');
  });

  it('carries enchantments and constraints into the spec', () => {
    const body = pieceDesignBody('Iron Sword', {
      outputSubtype: 'sword',
      enchantments: ['fire', 'strength'],
      constraints: 'must be one-handed',
    });
    expect(body.spec.enchantments).toEqual(['fire', 'strength']);
    expect(body.spec.constraints).toBe('must be one-handed');
  });

  it('drops unknown kinds and enchantments instead of sending them', () => {
    const body = pieceDesignBody('Odd Piece', {
      outputSubtype: 'not-a-kind',
      enchantments: ['fire', 'not-an-enchantment'],
      constraints: '  ',
    });
    expect(body.spec.output_subtype).toBe('piece');
    expect(body.spec.enchantments).toEqual(['fire']);
    expect(body.spec.constraints).toBeUndefined();
  });

  it('names the kinds and enchantments the server knows', () => {
    expect(CRAFTING_OUTPUT_SUBTYPES).toContain('sword');
    expect(CRAFTING_OUTPUT_SUBTYPES).toContain('building_plan');
    expect(CRAFTING_ENCHANTMENTS).toContain('fire');
    expect(CRAFTING_ENCHANTMENTS).toContain('healing');
  });
});

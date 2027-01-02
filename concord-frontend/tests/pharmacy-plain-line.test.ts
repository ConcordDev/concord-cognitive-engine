import { describe, it, expect } from 'vitest';
import { plainLine } from '@/components/pharmacy/InteractionReviewResult';

describe('interaction results lead with a plain line', () => {
  it('names the label that mentions the other drug and says to ask, with no invented severity', () => {
    const line = plainLine({ drug1: 'warfarin', drug2: 'aspirin', matches: [{ field: 'drug_interactions', matchedTerm: 'aspirin', matchKind: 'name', sentence: 's', mentionedIn: 'warfarin', mentions: 'aspirin', label: { name: 'Warfarin sodium' } }] });
    expect(line).toBe('The Warfarin sodium label mentions aspirin. Ask your pharmacist or doctor before taking them together.');
    expect(line).not.toMatch(/major|moderate|minor|safe/i);
  });
});

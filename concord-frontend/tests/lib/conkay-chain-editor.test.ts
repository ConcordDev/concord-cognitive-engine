import { describe, it, expect } from 'vitest';
import {
  draftErrors, exampleChain, missingQuestions, plugOptions, removeStep, renameStep,
  serializeSteps, type ChainableCheck, type StepDraft,
} from '@/lib/conkay/chain-editor';

// A trimmed stand-in for the server catalogue (conkay_design.solvers):
// same ids/ports/dims as server/lib/conkay/compose/chain.js for these two.
const CATALOGUE: ChainableCheck[] = [
  {
    id: 'geometry.plate-mass', title: 'Plate mass and volume', solver: 'mass.part', reference: 'm = V·ρ',
    inputs: [
      { name: 'length', dim: 'length', unit: 'mm', required: true },
      { name: 'width', dim: 'length', unit: 'mm', required: true },
      { name: 'thickness', dim: 'length', unit: 'mm', required: true },
      { name: 'density', dim: 'density', unit: 'kg/m3', required: false, defaultFrom: 'material' },
    ],
    outputs: [
      { name: 'mass', dim: 'mass', unit: 'kg', required: true },
      { name: 'area', dim: 'area', unit: 'm2', required: true },
    ],
  },
  {
    id: 'cost.material', title: 'Material cost', solver: 'cost.part', reference: 'cost = mass × price per kg',
    inputs: [
      { name: 'mass', dim: 'mass', unit: 'kg', required: true },
      { name: 'pricePerKg', dim: 'price_per_mass', unit: 'USD/kg', required: false, defaultFrom: 'material' },
    ],
    outputs: [{ name: 'cost', dim: 'money', unit: 'USD', required: true }],
  },
];

const plate: StepDraft = {
  uid: 1, id: 'plate', check: 'geometry.plate-mass', material: 'steel-a36',
  inputs: { length: { kind: 'value', text: '200 mm' }, width: { kind: 'value', text: '100 mm' }, thickness: { kind: 'value', text: '10 mm' } },
};
const cost: StepDraft = {
  uid: 2, id: 'cost', check: 'cost.material', material: 'steel-a36',
  inputs: { mass: { kind: 'plug', from: 'plate.mass' } },
};

describe('plug options: only dimension-matching outputs of other steps', () => {
  it('offers plate.mass for a mass port, never plate.area or its own outputs', () => {
    const massPort = CATALOGUE[1].inputs[0];
    expect(plugOptions([plate, cost], CATALOGUE, cost.uid, massPort).map((o) => o.from)).toEqual(['plate.mass']);
    const lengthPort = CATALOGUE[0].inputs[0];
    expect(plugOptions([plate, cost], CATALOGUE, plate.uid, lengthPort)).toEqual([]);
  });
});

describe('missing inputs are questions', () => {
  it('names each missing required port with its unit; material ports are covered by a named material', () => {
    const bare: StepDraft = { ...plate, inputs: { length: { kind: 'value', text: '200 mm' } } };
    const qs = missingQuestions([bare], CATALOGUE);
    expect(qs.map((q) => q.port)).toEqual(['width', 'thickness']); // density covered by steel-a36
    expect(qs[0].ask).toMatch(/width for step plate.*unit.*"mm"/);
  });

  it('a plugged input and a complete chain ask nothing', () => {
    expect(missingQuestions([plate, cost], CATALOGUE)).toEqual([]);
  });
});

describe('draft refusals mirror the server', () => {
  it('bare nonzero number refused naming the unit (the 1000x plate lesson)', () => {
    const s: StepDraft = { ...plate, inputs: { ...plate.inputs, length: { kind: 'value', text: '200' } } };
    expect(draftErrors([s], CATALOGUE).join(' ')).toMatch(/step plate\.length: bare number 200 has no unit — write "200 mm"/);
  });

  it('incompatible plug refused, not converted', () => {
    const s: StepDraft = { ...cost, inputs: { mass: { kind: 'plug', from: 'plate.area' } } };
    expect(draftErrors([plate, s], CATALOGUE).join(' ')).toMatch(/incompatible plug — plate\.area is area \(m2\) but mass expects mass \(kg\)/);
  });

  it('duplicate ids, dotted ids and cycles refused', () => {
    expect(draftErrors([plate, { ...cost, id: 'plate' }], CATALOGUE).join(' ')).toMatch(/Duplicate step id "plate"/);
    expect(draftErrors([{ ...plate, id: 'my.plate' }], CATALOGUE).join(' ')).toMatch(/contains a dot/);
    const loopCheck: ChainableCheck = {
      id: 'x.loop', title: 'Loop', solver: 'x', reference: 'x',
      inputs: [{ name: 'length', dim: 'length', unit: 'mm', required: true }],
      outputs: [{ name: 'length', dim: 'length', unit: 'mm', required: true }],
    };
    const cat = [...CATALOGUE, loopCheck];
    const s1: StepDraft = { uid: 4, id: 's1', check: 'x.loop', material: '', inputs: { length: { kind: 'plug', from: 's2.length' } } };
    const s2: StepDraft = { uid: 5, id: 's2', check: 'x.loop', material: '', inputs: { length: { kind: 'plug', from: 's1.length' } } };
    expect(draftErrors([s1, s2], cat).join(' ')).toMatch(/Cycle in chain: s1 → s2 → s1/);
  });
});

describe('serialize / remove / rename', () => {
  it('omits blanks, keeps quantities as typed, plugs as {from}', () => {
    expect(serializeSteps([plate, cost])).toEqual([
      { id: 'plate', check: 'geometry.plate-mass', material: 'steel-a36', inputs: { length: '200 mm', width: '100 mm', thickness: '10 mm' } },
      { id: 'cost', check: 'cost.material', material: 'steel-a36', inputs: { mass: { from: 'plate.mass' } } },
    ]);
  });

  it('removing a step clears plugs pointing at it, named', () => {
    const r = removeStep([plate, cost], plate.uid);
    expect(r.clearedPlugs).toEqual(['cost.mass ← plate.mass']);
    expect(r.steps[0].inputs.mass).toEqual({ kind: 'value', text: '' });
  });

  it('renaming a step rewires its plugs', () => {
    const r = renameStep([plate, cost], plate.uid, 'bracket');
    expect(r[1].inputs.mass).toEqual({ kind: 'plug', from: 'bracket.mass' });
  });

  it('the bracket example is a valid, complete chain against its checks', () => {
    const ex = exampleChain(10);
    expect(ex.map((s) => s.id)).toEqual(['plate', 'cost', 'bend', 'bolts', 'fatigue', 'heat']);
    const wire = serializeSteps(ex);
    expect(wire[1].inputs).toEqual({ mass: { from: 'plate.mass' } });
    expect(wire[4].inputs).toMatchObject({ stressRange: { from: 'bend.maxStress' } });
    expect(wire[5].inputs).toMatchObject({ area: { from: 'plate.area' } });
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

type Call = { domain: string; action: string; input: Record<string, unknown> };
const calls: Call[] = [];
let people: Array<Record<string, unknown>> = [];
let medsOverride: Array<Record<string, unknown>> | null = null;

vi.mock('@/lib/api/client', () => {
  const run = async (domain: string, action: string, input: Record<string, unknown>) => {
    calls.push({ domain, action, input });
    if (action === 'people-list') return { data: { ok: true, result: { people } } };
    if (action === 'people-add') {
      const p = { id: `p${people.length + 1}`, kind: input.kind, displayName: input.kind === 'self' ? 'Me' : String(input.name), dob: input.dob };
      people = [...people, p];
      return { data: { ok: true, result: { person: p } } };
    }
    if (action === 'today-doses') return { data: { ok: true, result: { doses: [] } } };
    if (action === 'med-add') return { data: { ok: true, result: { medication: { id: 'm9', name: input.name } } } };
    if (action === 'med-list' && medsOverride) return { data: { ok: true, result: { medications: medsOverride } } };
    if (action === 'med-list') return { data: { ok: true, result: { medications: [{ id: 'm1', name: 'Warfarin', quantity: 10, refillsRemaining: 1 }, { id: 'm2', name: 'Ibuprofen', quantity: 5, refillsRemaining: 0 }] } } };
    if (action === 'refill-list') return { data: { ok: true, result: { refills: [] } } };
    if (action === 'refills-due') return { data: { ok: true, result: { due: [] } } };
    if (action === 'vaccines-due') return { data: { ok: true, result: { supported: true, source: 'CDC routine immunization schedules', scheduleYear: 2025, caveat: 'Routine only.', items: [{ id: 'mmr', name: 'MMR (measles, mumps, rubella)', status: 'due', dose: 2, of: 2 }, { id: 'hepb', name: 'Hepatitis B', status: 'complete' }] } } };
    if (action === 'immunizations-list') return { data: { ok: true, result: { immunizations: [{ id: 'i1', vaccine: 'Hepatitis B', administeredAt: '2019-01-01' }] } } };
    if (action === 'appointment-list') return { data: { ok: true, result: { appointments: [{ id: 'a1', title: 'Checkup', date: '2027-01-05', time: '09:00', place: 'Clinic', status: 'upcoming' }] } } };
    if (action === 'drugInteractionCheck') return { data: { ok: true, result: { interactions: [{ drug1: 'Warfarin', drug2: 'Ibuprofen', sentence: 'NSAIDs increase bleeding risk.', labelName: 'Warfarin Sodium', labelDate: '2024-01-01' }], noMatch: [{ drug1: 'Warfarin', drug2: 'Vitamin D', reason: 'no_mention' }], disclaimer: 'x' } } };
    if (action === 'allergies-list') return { data: { ok: true, result: { allergies: [], nkda: { at: '2026-12-01T00:00:00Z' } } } };
    if (action === 'fhir-export') return { data: { ok: true, result: { bundle: { resourceType: 'Bundle' } } } };
    if (action === 'fhir-import') return { data: { ok: true, result: { person: { id: 'p-imp', kind: 'self', displayName: 'Imported' }, imported: { allergies: 1, immunizations: 1, medications: 1, skipped: 1 } } } };
    if (action === 'people-delete') { people = people.filter((x) => x.id !== input.id); return { data: { ok: true, result: { deleted: input.id } } }; }
    if (action === 'dose-log') return { data: { ok: true, result: { dose: { id: 'd1' } } } };
    return { data: { ok: true, result: {} } };
  };
  return {
    lensRun: vi.fn((a: unknown, b?: string, c?: Record<string, unknown>) =>
      typeof a === 'string' ? run(a, b as string, c || {}) : run((a as Call).domain, (a as Call).action, (a as Call).input)),
  };
});

import { MyHealth } from '@/components/healthcare/MyHealth';

describe('My Health', () => {
  beforeEach(() => { calls.length = 0; people = []; });

  it('someone added by mistake can be removed after a confirm; you cannot remove yourself', async () => {
    people = [{ id: 'p1', kind: 'self', displayName: 'Me' }, { id: 'p2', kind: 'dependent', displayName: 'TEST Kid' }];
    render(<MyHealth onOpenChart={() => {}} />);
    expect(await screen.findByRole('heading', { name: 'Me' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Remove Me$/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'TEST Kid' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove TEST Kid' }));
    expect(calls.some((c) => c.action === 'people-delete')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(calls.find((c) => c.action === 'people-delete')?.input).toEqual({ id: 'p2' }));
    expect(await screen.findByText('Removed TEST Kid and their records.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'TEST Kid' })).toBeNull());
  });

  it('a fresh account is asked who it is keeping track of', async () => {
    render(<MyHealth onOpenChart={() => {}} />);
    expect(await screen.findByText('Who are you keeping track of?')).toBeTruthy();
    expect(screen.getByText('Me')).toBeTruthy();
    expect(screen.getByText('Someone I care for')).toBeTruthy();
    expect(screen.getByText('A pet')).toBeTruthy();
  });

  it('picking "Someone I care for" creates a dependent and lands on their day', async () => {
    render(<MyHealth onOpenChart={() => {}} />);
    fireEvent.click(await screen.findByText('Someone I care for'));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ada Reyes' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(screen.getByText('Today')).toBeTruthy());
    expect(screen.getByText('Due soon')).toBeTruthy();
    expect(screen.getByText('Medicines')).toBeTruthy();
    const add = calls.find((c) => c.action === 'people-add');
    expect(add?.input.kind).toBe('dependent');
    // everything on the person's day is asked for that person only
    expect(calls.filter((c) => c.action === 'med-list').every((c) => c.input.personId === 'p1')).toBe(true);
  });

  it('check my list shows a review row with the label sentence, in amber, never green', async () => {
    people = [{ id: 'p1', kind: 'self', displayName: 'Me' }];
    const { container } = render(<MyHealth onOpenChart={() => {}} />);
    fireEvent.click(await screen.findByText('Check my list'));
    expect(await screen.findByText(/NSAIDs increase bleeding risk/)).toBeTruthy();
    expect(screen.getByText(/Review with a pharmacist:/)).toBeTruthy();
    expect(screen.getByText('1 pair to review with a pharmacist')).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('What the labels say about your list'));
    expect(container.innerHTML).not.toMatch(/emerald|green|#86efac/);
  });

  it('a refill is requested for the medicine of the chosen person', async () => {
    people = [{ id: 'p1', kind: 'self', displayName: 'Me' }];
    render(<MyHealth onOpenChart={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /^Warfarin/ })); // pick the bottle, then ask for its refill
    fireEvent.click(await screen.findByText('Request refill'));
    await waitFor(() => expect(calls.some((c) => c.action === 'refill-request' && c.input.medId === 'm1')).toBe(true));
  });
});

import { summaryHtml } from '@/components/healthcare/healthSummary';
describe('vaccines section', () => {
  it('shows what is due with its source and year, hides completed series, and lists recorded vaccines', async () => {
    people = [{ id: 'p1', kind: 'dependent', displayName: 'Ada', dob: '2018-05-14' }];
    render(<MyHealth onOpenChart={() => {}} />);
    expect(await screen.findByText(/MMR \(measles, mumps, rubella\) — dose 2 of 2/)).toBeTruthy();
    expect(screen.getByText(/CDC routine immunization schedules, 2025 schedule/)).toBeTruthy();
    expect(screen.getByText('Hepatitis B')).toBeTruthy(); // the recorded one
    expect(screen.queryByText(/Hepatitis B — dose/)).toBeNull();
  });
});

describe('one-page summary', () => {
  const base = { name: 'Ada <b>Reyes</b>', kindLabel: 'Someone I care for', dob: '2018-05-14', allergies: [], nkdaAt: null, medicines: [], vaccines: [], appointments: [], printedOn: '12/18/2026' };
  it('says "No allergies recorded yet" when nothing was stated, and escapes names', () => {
    const h = summaryHtml(base);
    expect(h).toContain('No allergies recorded yet');
    expect(h).toContain('Ada &lt;b&gt;Reyes&lt;/b&gt;');
    expect(h).toContain('Not a medical device. Not medical advice.');
  });
  it('lists what is recorded and states NKDA with its date', () => {
    const h = summaryHtml({ ...base, nkdaAt: '2026-12-01T10:00:00Z', medicines: [{ name: 'Amoxicillin', strength: '250 mg' }], vaccines: [{ vaccine: 'MMR', administeredAt: '2019-06-01' }], appointments: [{ title: 'Checkup', date: '2027-01-05', time: '09:00' }] });
    expect(h).toContain('No known allergies (stated 2026-12-01)');
    expect(h).toContain('Amoxicillin 250 mg');
    expect(h).toContain('MMR — 2019-06-01');
    expect(h).toContain('Checkup — 2027-01-05 09:00');
  });

  it('times written with a new medicine become its dose schedule, so a dose can appear in Today', async () => {
    calls.length = 0;
    people = [{ id: 'p1', kind: 'self', displayName: 'Me' }];
    render(<MyHealth onOpenChart={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a medicine' }));
    fireEvent.change(await screen.findByLabelText('Medicine name'), { target: { value: 'Lisinopril' } });
    fireEvent.change(screen.getByLabelText('Times a day'), { target: { value: '8:00, 20:00' } });
    fireEvent.click(screen.getByText('Add medicine'));
    await waitFor(() => expect(calls.some((c) => c.action === 'schedule-set')).toBe(true));
    const sch = calls.find((c) => c.action === 'schedule-set');
    expect(sch?.input.medId).toBe('m9');
    expect(sch?.input.times).toEqual(['08:00', '20:00']);
  });

  it('times that are not times are refused before anything is saved', async () => {
    calls.length = 0;
    people = [{ id: 'p1', kind: 'self', displayName: 'Me' }];
    render(<MyHealth onOpenChart={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a medicine' }));
    fireEvent.change(await screen.findByLabelText('Medicine name'), { target: { value: 'Lisinopril' } });
    fireEvent.change(screen.getByLabelText('Times a day'), { target: { value: 'morning' } });
    fireEvent.click(screen.getByText('Add medicine'));
    expect(await screen.findByText(/Write times like 08:00, 20:00/)).toBeTruthy();
    expect(calls.some((c) => c.action === 'med-add')).toBe(false);
  });

  it('the cabinet shows one bottle per medicine with its supply, and the day dial counts doses honestly', async () => {
    people = [{ id: 'p1', kind: 'self', displayName: 'Me' }];
    render(<MyHealth onOpenChart={() => {}} />);
    expect(await screen.findByRole('button', { name: /^Warfarin.*about 10 days|^Warfarin.*10 on hand/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Ibuprofen.*5 on hand/ })).toBeTruthy();
    expect(screen.getByRole('img', { name: /Today's doses on the day: 0 of 0 taken/ })).toBeTruthy();
    expect(screen.getByRole('img', { name: /No dose history yet/ })).toBeTruthy();
  });

  it('a person with no medicines sees an empty shelf and the first bottle form, not a blank page', async () => {
    people = [{ id: 'p1', kind: 'self', displayName: 'Me' }];
    medsOverride = [];
    render(<MyHealth onOpenChart={() => {}} />);
    expect(await screen.findByText('The shelf is empty.')).toBeTruthy();
    expect(screen.getByText('Fill the first bottle')).toBeTruthy();
    expect(screen.getByLabelText('Medicine name')).toBeTruthy();
    medsOverride = null;
  });
});

describe('My Health remaining day actions', () => {
  beforeEach(() => { calls.length = 0; people = []; medsOverride = null; });

  it('prints the summary, downloads FHIR, opens the chart, and records a vaccine', async () => {
    people = [{ id: 'p1', kind: 'self', displayName: 'Me', dob: '1990-01-01' }];
    const opened: string[] = [];
    URL.createObjectURL = vi.fn(() => 'blob:fhir') as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn() as typeof URL.revokeObjectURL;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue({
      print: vi.fn(), focus: vi.fn(), addEventListener: vi.fn(),
    } as unknown as Window);
    render(<MyHealth onOpenChart={(id) => opened.push(id)} />);
    fireEvent.click(await screen.findByText('Print summary'));
    await waitFor(() => expect(calls.some((c) => c.action === 'allergies-list')).toBe(true));
    fireEvent.click(screen.getByText('Download FHIR file'));
    await waitFor(() => expect(calls.some((c) => c.action === 'fhir-export')).toBe(true));
    fireEvent.click(screen.getByText('Open chart'));
    expect(opened).toEqual(['p1']);
    fireEvent.click(screen.getByText('Record vaccine'));
    expect(await screen.findByText(/Add the vaccine and the date/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Vaccine name'), { target: { value: 'Tdap' } });
    fireEvent.change(screen.getByLabelText('Vaccine date'), { target: { value: '2026-12-01' } });
    fireEvent.click(screen.getByText('Record vaccine'));
    await waitFor(() => expect(calls.some((c) => c.action === 'immunizations-add' && c.input.vaccine === 'Tdap')).toBe(true));
  });

  it('edits and deletes a recorded vaccine, and shows a due refill plus an appointment', async () => {
    people = [{ id: 'p1', kind: 'dependent', displayName: 'Ada' }];
    render(<MyHealth onOpenChart={() => {}} />);
    expect(await screen.findByText('Hepatitis B')).toBeTruthy();
    expect(screen.getByText(/Checkup · 2027-01-05 at 09:00 · Clinic/)).toBeTruthy();
    fireEvent.click(screen.getByText('Edit'));
    fireEvent.change(screen.getByLabelText('Date given'), { target: { value: '2019-02-02' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(calls.some((c) => c.action === 'immunizations-update')).toBe(true));
    fireEvent.click(await screen.findByText('Delete'));
    fireEvent.click(screen.getByText('Yes, delete'));
    await waitFor(() => expect(calls.some((c) => c.action === 'immunizations-delete')).toBe(true));
  });

  it('adds a pet, imports a FHIR file, and refuses a nameless dependent', async () => {
    people = [{ id: 'p1', kind: 'dependent', displayName: 'Ada' }];
    render(<MyHealth onOpenChart={() => {}} />);
    fireEvent.click(await screen.findByText('+ Me'));
    await waitFor(() => expect(calls.some((c) => c.action === 'people-add' && c.input.kind === 'self')).toBe(true));
    fireEvent.click(screen.getByText('A pet'));
    fireEvent.click(screen.getByText('Save'));
    expect(await screen.findByText('Add a name.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Nori' } });
    fireEvent.change(screen.getByLabelText('Species'), { target: { value: 'cat' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(calls.some((c) => c.action === 'people-add' && c.input.kind === 'pet')).toBe(true));
    const file = new File(['{"resourceType":"Bundle"}'], 'chart.json', { type: 'application/json' });
    fireEvent.change(screen.getByLabelText('Import a FHIR file'), { target: { files: [file] } });
    expect(await screen.findByText(/Added Imported/)).toBeTruthy();
  });

  it("a child's aspirin warning stays on the page with the label's own words", async () => {
    people = [{ id: 'p1', kind: 'dependent', displayName: 'Ada', dob: '2019-06-01' }];
    medsOverride = [{ id: 'm1', name: 'Aspirin', quantity: 0, refillsRemaining: 0, childWarning: { sentence: "Reye's syndrome: do not use.", source: 'FDA label rule', advice: 'Ask a doctor or pharmacist.' } }];
    render(<MyHealth onOpenChart={() => {}} />);
    if (!screen.queryByText(/Reye's syndrome/)) {
      const pick = screen.queryByText('Ada'); if (pick) fireEvent.click(pick);
    }
    expect(await screen.findByText(/Reye's syndrome: do not use/)).toBeTruthy();
    medsOverride = null;
  });
});

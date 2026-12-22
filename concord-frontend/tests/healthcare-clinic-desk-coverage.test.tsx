import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';

type Spec = { domain?: string; action?: string; input?: Record<string, unknown> };
const calls: Array<{ action: string; input: Record<string, unknown> }> = [];

function actionOf(a: unknown, b?: unknown, c?: Record<string, unknown>): { action: string; input: Record<string, unknown> } {
  if (typeof a === 'string') return { action: String(b || ''), input: c || {} };
  const spec = (a || {}) as Spec;
  return { action: spec.action || '', input: spec.input || {} };
}

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRun(...args),
}));

import { AIScribePanel } from '@/components/healthcare/AIScribePanel';
import { CdsOrderCheckPanel } from '@/components/healthcare/CdsOrderCheckPanel';
import { EncountersPanel } from '@/components/healthcare/EncountersPanel';
import { EpicShell } from '@/components/healthcare/EpicShell';
import { PatientChart } from '@/components/healthcare/PatientChart';
import { PatientsPanel } from '@/components/healthcare/PatientsPanel';

const PATIENT = { id: 'pat_1', firstName: 'Ada', lastName: 'Lynn', mrn: 'MRN-1', dob: '1990-01-01', sex: 'F', phone: '555', email: 'a@b.c', insurancePlan: 'Plan', insuranceMemberId: 'M1' };

const OPEN_ENC = {
  id: 'enc_1', number: 'E-1', patientId: 'pat_1', patientName: 'Lynn, Ada',
  encounterType: 'office_visit', encounteredAt: '2026-12-18T10:00:00Z',
  chiefComplaint: 'Cough', subjective: '3 days', objective: 'Lungs clear',
  assessment: 'URI', plan: 'Rest', diagnosisCodes: ['J06.9'], cptCodes: [],
  provider: 'Dr Ruiz', status: 'open' as const, signedAt: null as string | null,
};

beforeEach(() => {
  calls.length = 0;
  lensRun.mockReset();
  lensRun.mockImplementation(async (a: unknown, b?: unknown, c?: Record<string, unknown>) => {
    const { action, input } = actionOf(a, b, c);
    calls.push({ action, input });
    if (action === 'ai-scribe') {
      return { data: { ok: true, result: { source: 'deterministic', soap: { chiefComplaint: 'Cough', subjective: '3 days', objective: '', assessment: 'URI', plan: 'Rest' } } } };
    }
    if (action === 'cds-order-check') {
      if (input.orderName === 'Lorazepam') {
        return { data: { ok: true, result: { patient: { name: 'Ada Lynn', age: 36 }, coverage: ['Beers'], orderName: 'Lorazepam', orderKind: 'medication', alerts: [{ severity: 'major', code: 'BEERS', message: 'Avoid in older adults.' }, { severity: 'moderate', code: 'DUP', message: 'Possible duplicate.' }], alertCount: 2, hasMajor: true, clean: false } } };
      }
      return { data: { ok: true, result: { patient: { name: 'Ada Lynn', age: 36 }, coverage: ['duplicate'], orderName: String(input.orderName), orderKind: 'lab', alerts: [], alertCount: 0, hasMajor: false, clean: true } } };
    }
    if (action === 'encounters-list') return { data: { ok: true, result: { encounters: [OPEN_ENC] } } };
    if (action === 'patients-detail') return { data: { ok: true, result: { patient: PATIENT } } };
    if (action === 'smartphrases-list') return { data: { ok: true, result: { smartPhrases: [{ id: 'sp1', name: '.ros', text: 'ROS negative' }] } } };
    if (action === 'encounters-create') return { data: { ok: true, result: { encounter: { ...OPEN_ENC, id: 'enc_2', chiefComplaint: String(input.chiefComplaint || '') } } } };
    if (action === 'smartphrases-expand') return { data: { ok: true, result: { expanded: 'ROS negative' } } };
    if (action === 'visit-summary') return { data: { ok: true, result: { text: 'After visit: rest.' } } };
    if (action === 'exportEncounter') return { data: { ok: true, result: { encounter: { id: 'enc_1' } } } };
    if (action === 'record-get') {
      return { data: { ok: true, result: {
        vitals: [
          { channel: 'heart_rate', value: 72, unit: 'bpm', recordedAt: '2026-12-01T00:00:00Z' },
          { channel: 'heart_rate', value: 140, unit: 'bpm', recordedAt: '2026-12-18T00:00:00Z' },
          { channel: 'weight', value: 150, unit: 'lb', recordedAt: '2026-12-18T00:00:00Z' },
        ],
        allergies: [
          { substance: 'Penicillin', reaction: 'Anaphylaxis', severity: 'life_threatening' },
          { substance: 'Pollen', reaction: 'Sneeze', severity: 'mild' },
          { substance: 'Latex', reaction: 'Rash', severity: 'moderate' },
          { substance: 'Sulfa', reaction: 'Hives', severity: 'severe' },
        ],
        immunizations: [{ vaccine: 'Tdap', administeredAt: '2020-01-01', doseNumber: 1, totalDoses: 1 }],
        conditions: [
          { name: 'Asthma', diagnosedAt: '2010-01-01', status: 'active' },
          { name: 'Eczema', diagnosedAt: '2012-01-01', status: 'remission' },
          { name: 'Flu', diagnosedAt: '2024-01-01', status: 'resolved' },
        ],
      } } };
    }
    if (action === 'patients-list') {
      const all = [
        { ...PATIENT, id: 'pat_2', firstName: 'Bea', lastName: 'Ng', mrn: 'MRN-9', sex: 'M', dob: 'not-a-date' },
        PATIENT,
      ];
      const q = String(input.q || '').toLowerCase();
      const patients = q ? all.filter((p) => `${p.lastName} ${p.firstName} ${p.mrn}`.toLowerCase().includes(q)) : all;
      return { data: { ok: true, result: { patients } } };
    }
    if (action === 'patients-create') return { data: { ok: true, result: { patient: { id: 'pat_new' } } } };
    if (action === 'patients-delete') return { data: { ok: true, result: {} } };
    return { data: { ok: true, result: {} } };
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AI scribe panel', () => {
  it('structures a long transcript, copies the SOAP note, and applies it to the encounter', async () => {
    const writeText = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText } });
    render(<AIScribePanel patient={PATIENT} encounter={{ id: 'enc_1', number: 'E-1', encounterType: 'office_visit', status: 'open' }} />);
    expect(screen.getByText(/Lynn, Ada/)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/Paste or dictate/), { target: { value: 'Patient is a 45 year old with three days of cough and fever.' } });
    fireEvent.click(screen.getByText('Structure SOAP'));
    expect(await screen.findByText('Cough')).toBeTruthy();
    expect(screen.getByText('(empty)')).toBeTruthy();
    expect(screen.getByText(/deterministic/)).toBeTruthy();
    fireEvent.click(screen.getByText('Copy'));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(await screen.findByText('SOAP note copied to clipboard.')).toBeTruthy();
    fireEvent.click(screen.getByText('Apply to encounter'));
    await waitFor(() => expect(calls.some((c) => c.action === 'encounters-save-soap' && c.input.aiDraft === true)).toBe(true));
    expect(await screen.findByText('Applied')).toBeTruthy();
  });

  it('shows the backend error when structuring fails', async () => {
    lensRun.mockImplementation(async () => ({ data: { ok: false, error: 'Scribe unavailable' } }));
    render(<AIScribePanel />);
    fireEvent.change(screen.getByPlaceholderText(/Paste or dictate/), { target: { value: 'Patient is a 45 year old with three days of cough and fever.' } });
    fireEvent.click(screen.getByText('Structure SOAP'));
    expect(await screen.findByText('Scribe unavailable')).toBeTruthy();
  });

  it('says when the browser cannot dictate', () => {
    render(<AIScribePanel />);
    fireEvent.click(screen.getByText('Voice dictate'));
    expect(screen.getByText(/does not support voice dictation/)).toBeTruthy();
  });

  it('refuses a transcript that is only spaces, even when the character count looks long enough', () => {
    render(<AIScribePanel />);
    fireEvent.change(screen.getByPlaceholderText(/Paste or dictate/), { target: { value: ' '.repeat(40) } });
    fireEvent.click(screen.getByText('Structure SOAP'));
    expect(screen.getByText(/Transcript too short/)).toBeTruthy();
    expect(calls.some((c) => c.action === 'ai-scribe')).toBe(false);
  });

  it('dictation writes final and interim speech into the transcript, then stop ends the recording', async () => {
    type Rec = {
      continuous: boolean; interimResults: boolean; lang: string;
      start: () => void; stop: () => void;
      onresult: ((e: { resultIndex: number; results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> }) => void) | null;
      onerror: ((e: { error: string }) => void) | null;
      onend: (() => void) | null;
    };
    const holder: { rec: Rec | null } = { rec: null };
    class FakeRec implements Rec {
      continuous = false; interimResults = false; lang = '';
      onresult: Rec['onresult'] = null; onerror: Rec['onerror'] = null; onend: Rec['onend'] = null;
      start() { holder.rec = this; }
      stop() { this.onend?.(); }
    }
    (window as unknown as { SpeechRecognition: typeof FakeRec }).SpeechRecognition = FakeRec;
    render(<AIScribePanel />);
    fireEvent.click(screen.getByText('Voice dictate'));
    expect(screen.getByText('Stop')).toBeTruthy();
    act(() => {
      holder.rec!.onresult?.({
        resultIndex: 0,
        results: [
          { 0: { transcript: 'cough for three days' }, isFinal: true },
          { 0: { transcript: 'and fever' }, isFinal: false },
        ],
      });
    });
    await waitFor(() => expect((screen.getByPlaceholderText(/Paste or dictate/) as HTMLTextAreaElement).value).toMatch(/cough for three days/));
    fireEvent.click(screen.getByText('Stop'));
    expect(screen.getByText('Voice dictate')).toBeTruthy();
    act(() => { holder.rec!.onerror?.({ error: 'not-allowed' }); });
    delete (window as unknown as { SpeechRecognition?: typeof FakeRec }).SpeechRecognition;
  });
});

describe('order check panel', () => {
  it('runs a clean check and a major alert from the entered order', async () => {
    render(<CdsOrderCheckPanel patientId="pat_1" />);
    expect(screen.getByText(/Enter a proposed order/)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/Order name/), { target: { value: 'CBC' } });
    fireEvent.keyDown(screen.getByPlaceholderText(/Order name/), { key: 'Enter' });
    expect(await screen.findByText(/Nothing to flag for/)).toBeTruthy();
    expect(screen.getByText(/not proof the order is safe/)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/Order name/), { target: { value: 'Lorazepam' } });
    fireEvent.click(screen.getByText('Run check'));
    expect(await screen.findByText('Avoid in older adults.')).toBeTruthy();
    expect(screen.getByText('Possible duplicate.')).toBeTruthy();
    expect(screen.getByText('major')).toBeTruthy();
    expect(screen.getByText('moderate')).toBeTruthy();
    expect(screen.getByText(/36 years old/)).toBeTruthy();
  });

  it('shows the backend error when the check fails', async () => {
    lensRun.mockImplementation(async () => ({ data: { ok: false, error: 'No chart for this patient' } }));
    render(<CdsOrderCheckPanel patientId="pat_1" />);
    fireEvent.change(screen.getByPlaceholderText(/Order name/), { target: { value: 'CBC' } });
    fireEvent.click(screen.getByText('Run check'));
    expect(await screen.findByText('No chart for this patient')).toBeTruthy();
  });
});

describe('encounters panel', () => {
  it('opens the first encounter, saves SOAP, expands a phrase, and signs after review of an AI draft', async () => {
    lensRun.mockImplementation(async (a: unknown, b?: unknown, c?: Record<string, unknown>) => {
      const { action, input } = actionOf(a, b, c);
      calls.push({ action, input });
      if (action === 'encounters-list') return { data: { ok: true, result: { encounters: [{ ...OPEN_ENC, aiDraft: true }] } } };
      if (action === 'patients-detail') return { data: { ok: true, result: { patient: PATIENT } } };
      if (action === 'smartphrases-list') return { data: { ok: true, result: { smartPhrases: [{ id: 'sp1', name: '.ros', text: 'ROS negative' }] } } };
      if (action === 'smartphrases-expand') return { data: { ok: true, result: { expanded: 'ROS negative' } } };
      if (action === 'encounters-sign') return { data: { ok: true, result: {} } };
      return { data: { ok: true, result: {} } };
    });
    render(<EncountersPanel patientId="pat_1" />);
    expect(await screen.findByText(/Lynn, Ada/)).toBeTruthy();
    expect(screen.getByDisplayValue('Cough')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('Chief complaint'), { target: { value: 'Cough and fever' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(calls.some((c) => c.action === 'encounters-save-soap')).toBe(true));
    fireEvent.click(screen.getAllByText('Expand .dotphrases')[0]);
    await waitFor(() => expect(screen.getByDisplayValue('ROS negative')).toBeTruthy());
    expect(screen.getByText('.ros')).toBeTruthy();
    expect(screen.getByText('Sign note')).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/I read it and it is correct/));
    fireEvent.click(screen.getByText('Sign note'));
    await waitFor(() => expect(calls.some((c) => c.action === 'encounters-sign' && c.input.reviewed === true)).toBe(true));
  });

  it('creates an encounter from the new-visit form', async () => {
    lensRun.mockImplementation(async (a: unknown, b?: unknown, c?: Record<string, unknown>) => {
      const { action, input } = actionOf(a, b, c);
      calls.push({ action, input });
      if (action === 'encounters-list') return { data: { ok: true, result: { encounters: calls.some((c) => c.action === 'encounters-create') ? [OPEN_ENC] : [] } } };
      if (action === 'patients-detail') return { data: { ok: true, result: { patient: PATIENT } } };
      if (action === 'smartphrases-list') return { data: { ok: true, result: { smartPhrases: [] } } };
      if (action === 'encounters-create') return { data: { ok: true, result: { encounter: OPEN_ENC } } };
      return { data: { ok: true, result: {} } };
    });
    render(<EncountersPanel patientId="pat_1" />);
    expect(await screen.findByText('No encounters yet.')).toBeTruthy();
    expect(screen.getByText(/Pick an encounter or start a new one/)).toBeTruthy();
    fireEvent.click(screen.getByText('New'));
    fireEvent.change(screen.getByPlaceholderText('Chief complaint'), { target: { value: 'Sore throat' } });
    fireEvent.change(screen.getByPlaceholderText('Provider'), { target: { value: 'Dr Ruiz' } });
    fireEvent.change(screen.getByDisplayValue('office visit'), { target: { value: 'telehealth' } });
    fireEvent.click(screen.getByText('Start encounter'));
    await waitFor(() => expect(calls.some((c) => c.action === 'encounters-create' && c.input.chiefComplaint === 'Sore throat')).toBe(true));
    expect(await screen.findByDisplayValue('Cough')).toBeTruthy();
  });

  it('a signed note can open the after-visit summary and the structured export', async () => {
    lensRun.mockImplementation(async (a: unknown, b?: unknown, c?: Record<string, unknown>) => {
      const { action } = actionOf(a, b, c);
      calls.push({ action, input: {} });
      if (action === 'encounters-list') return { data: { ok: true, result: { encounters: [{ ...OPEN_ENC, status: 'signed', signedAt: '2026-12-18T12:00:00Z' }] } } };
      if (action === 'patients-detail') return { data: { ok: true, result: { patient: PATIENT } } };
      if (action === 'smartphrases-list') return { data: { ok: true, result: { smartPhrases: [] } } };
      if (action === 'visit-summary') return { data: { ok: true, result: { text: 'After visit: rest.' } } };
      if (action === 'exportEncounter') return { data: { ok: true, result: { encounter: { id: 'enc_1' } } } };
      return { data: { ok: true, result: {} } };
    });
    URL.createObjectURL = vi.fn(() => 'blob:enc') as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn() as typeof URL.revokeObjectURL;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(<EncountersPanel patientId="pat_1" />);
    fireEvent.click(await screen.findByText('After-visit summary'));
    expect(await screen.findByText('After visit: rest.')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Close'));
    fireEvent.click(screen.getByText('Export'));
    expect(await screen.findByText(/"id": "enc_1"/)).toBeTruthy();
    fireEvent.click(screen.getByText('.json'));
    expect(URL.createObjectURL).toHaveBeenCalled();
  });
});

describe('clinic shell', () => {
  it('shows badges, switches sections, and the phone drawer closes on Escape', () => {
    const onNavChange = vi.fn();
    render(
      <EpicShell activeNav="inbox" onNavChange={onNavChange} badges={{ inbox: 2, patients: 0, refills: '!' }} askBar={<div>ask</div>}>
        <div>work</div>
      </EpicShell>,
    );
    expect(screen.getByText('2')).toBeTruthy();
    expect(screen.getByText('!')).toBeTruthy();
    expect(screen.getByText('ask')).toBeTruthy();
    fireEvent.click(screen.getByText('Patients'));
    expect(onNavChange).toHaveBeenCalledWith('patients');
    fireEvent.click(screen.getByText('Sections'));
    expect(screen.getByLabelText('Close menu')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByLabelText('Close menu')).toBeNull();
  });
});

describe('patient chart summary', () => {
  it('shows the severe-allergy banner, latest vitals, allergies, vaccines and conditions', async () => {
    render(<PatientChart />);
    expect(await screen.findByText('SEVERE ALLERGY ALERT')).toBeTruthy();
    expect(screen.getAllByText('Penicillin').length).toBeGreaterThan(1);
    expect(screen.getByText('140')).toBeTruthy();
    expect(screen.getByText('Tdap')).toBeTruthy();
    expect(screen.getByText('Asthma')).toBeTruthy();
    expect(screen.getByText('remission')).toBeTruthy();
    expect(screen.queryByText('No allergies recorded yet')).toBeNull();
  });

  it('says when no record came back, and shows empty allergy and vaccine lists', async () => {
    lensRun.mockImplementation(async () => ({ data: { ok: true, result: null } }));
    const { unmount } = render(<PatientChart />);
    expect(await screen.findByText('No patient record found.')).toBeTruthy();
    unmount();
    lensRun.mockImplementation(async () => ({ data: { ok: true, result: { vitals: [], allergies: [], immunizations: [], conditions: [] } } }));
    render(<PatientChart />);
    expect(await screen.findByText('No allergies recorded yet')).toBeTruthy();
    expect(screen.getByText('No immunizations on record')).toBeTruthy();
  });
});

describe('patients panel', () => {
  it('lists patients, sorts by MRN, searches, registers, and removes after confirm', async () => {
    const onSelect = vi.fn();
    render(<PatientsPanel onSelect={onSelect} />);
    expect(await screen.findByText('Lynn, Ada')).toBeTruthy();
    expect(screen.getByText('Ng, Bea')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Sort patients'), { target: { value: 'mrn' } });
    expect(screen.getAllByText(/Open chart/).length).toBe(2);
    fireEvent.change(screen.getByPlaceholderText('Search name or MRN…'), { target: { value: 'Lynn' } });
    await waitFor(() => expect(screen.queryByText('Ng, Bea')).toBeNull());
    fireEvent.click(screen.getByText('Lynn, Ada'));
    expect(onSelect).toHaveBeenCalledWith('pat_1');
    fireEvent.click(screen.getByText('New'));
    fireEvent.click(screen.getByText('Register patient'));
    expect(screen.getByRole('alert').textContent).toMatch(/First and last name are required/);
    fireEvent.change(screen.getByLabelText('First name'), { target: { value: 'Cam' } });
    fireEvent.change(screen.getByLabelText('Last name'), { target: { value: 'Ortiz' } });
    fireEvent.change(screen.getByLabelText('Date of birth'), { target: { value: '2001-02-03' } });
    fireEvent.change(screen.getByLabelText('Sex'), { target: { value: 'X' } });
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '555-0100' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'cam@example.com' } });
    fireEvent.change(screen.getByLabelText('Insurance plan'), { target: { value: 'Plan B' } });
    fireEvent.change(screen.getByLabelText('Member ID'), { target: { value: 'MB-1' } });
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: '1 Main' } });
    fireEvent.click(screen.getByText('Register patient'));
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith('pat_new'));
    fireEvent.change(screen.getByPlaceholderText('Search name or MRN…'), { target: { value: '' } });
    expect(await screen.findByText('Lynn, Ada')).toBeTruthy();
    fireEvent.click(screen.getAllByText('Remove')[0]);
    fireEvent.click(screen.getByText('Confirm remove'));
    await waitFor(() => expect(calls.some((c) => c.action === 'patients-delete')).toBe(true));
  });

  it('Escape closes the new-patient form, and an empty search says so', async () => {
    render(<PatientsPanel onSelect={() => {}} />);
    await screen.findByText('Lynn, Ada');
    fireEvent.click(screen.getByText('New'));
    expect(screen.getByText('Register patient')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByText('Register patient')).toBeNull();
    fireEvent.change(screen.getByPlaceholderText('Search name or MRN…'), { target: { value: 'zzz' } });
    expect(await screen.findByText(/No patients match/)).toBeTruthy();
  });
});

// FIX-security-005: the vuln Add form had no error state at all — clicking
// Add with blank fields was a silent no-op (no message of any kind), and a
// CVSS out-of-range rejection surfaced only as a transient bottom-right
// toast, never as an inline message under the CVSS field. Root cause, one
// file (VulnManager.tsx): addVuln returned early on a blank title before
// any request, and on a rejected add it ignored the lensRun error envelope
// (lensRun returns { data: { ok:false, message } } instead of throwing),
// cleared the form, and refreshed — so the only feedback was the toast and
// the user's input was wiped. The cure adds a vulnError string state
// (the SOCConsole intelError idiom on this lens), rendered inline under the
// Add row, set to a required-field message on blank Add and to the server's
// human message on a rejected add, with the form-clear/refresh gated on
// success. The rejection itself is unchanged: no acceptance, no clamping.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import { VulnManager } from '@/components/security/VulnManager';

interface MockVuln {
  id: string;
  cveId: string | null;
  title: string;
  cvss: number | null;
  severity: string;
  status: string;
  kev: boolean;
  affectedAssetIds: string[];
}

let vulns: MockVuln[] = [];

function okEnvelope(result: unknown) {
  return { data: { ok: true, result, error: null } };
}

// The mock mirrors the server's verified behaviour (security.js vuln-add):
// readingOrNull(cvss, 0–10) returns null out of range, badNumber refuses
// with "cvss must be from 0 to 10"; a valid add appends to the list.
function installMock() {
  vulns = [];
  lensRunMock.mockImplementation(
    async (_domain: unknown, action: unknown, input?: Record<string, unknown>) => {
      switch (action) {
        case 'asset-list':
          return okEnvelope({ assets: [] });
        case 'vuln-list':
          return okEnvelope({ vulns });
        case 'security-dashboard':
          return okEnvelope({ assets: 0, openVulns: 0, bySeverity: {}, kev: 0, riskScore: 0, posture: 'healthy' });
        case 'vuln-add': {
          const cvss = input?.cvss as number | undefined;
          if (typeof cvss === 'number' && (!Number.isFinite(cvss) || cvss < 0 || cvss > 10)) {
            return { data: { ok: false, result: null, error: 'invalid_input', message: 'cvss must be from 0 to 10' } };
          }
          vulns = [
            ...vulns,
            {
              id: `v${vulns.length + 1}`,
              cveId: (input?.cveId as string) || null,
              title: input?.title as string,
              cvss: cvss ?? null,
              severity: 'high',
              status: 'open',
              kev: false,
              affectedAssetIds: [],
            },
          ];
          return okEnvelope({ id: `v${vulns.length}` });
        }
        default:
          return okEnvelope({});
      }
    },
  );
}

beforeEach(() => {
  lensRunMock.mockReset();
  installMock();
});

async function renderReady() {
  render(<VulnManager />);
  // The initial refresh() resolves the loading spinner before the form mounts.
  const add = await screen.findByRole('button', { name: 'Add vulnerability' });
  return { add };
}

function addCalls() {
  return lensRunMock.mock.calls.filter((c) => c[1] === 'vuln-add');
}

describe('FIX-security-005 — vuln Add form shows inline errors', () => {
  it('blank Add shows a required-field message and sends no request', async () => {
    const { add } = await renderReady();
    fireEvent.click(add);
    // The inline message is rendered under the Add row (role=alert).
    expect(await screen.findByRole('alert')).toHaveTextContent('A title is required to add a vulnerability.');
    expect(addCalls()).toHaveLength(0);
    expect(screen.queryByText('QA vuln')).not.toBeInTheDocument();
  });

  it('CVSS 99 shows the server message inline and adds nothing', async () => {
    const { add } = await renderReady();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'QA Security 0107B Vuln' } });
    fireEvent.change(screen.getByLabelText('CVSS'), { target: { value: '99' } });
    fireEvent.click(add);
    expect(await screen.findByRole('alert')).toHaveTextContent('cvss must be from 0 to 10');
    expect(addCalls()).toHaveLength(1);
    expect(screen.queryByText('QA Security 0107B Vuln')).not.toBeInTheDocument();
    // The rejection does not wipe the user's input — the message is actionable.
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('QA Security 0107B Vuln');
    expect((screen.getByLabelText('CVSS') as HTMLInputElement).value).toBe('99');
  });

  it('a valid add adds the vuln and clears the form', async () => {
    const { add } = await renderReady();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'QA valid vuln' } });
    fireEvent.change(screen.getByLabelText('CVSS'), { target: { value: '7.5' } });
    fireEvent.click(add);
    await waitFor(() => expect(screen.getByText('QA valid vuln')).toBeInTheDocument());
    expect(addCalls()).toHaveLength(1);
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('CVSS') as HTMLInputElement).value).toBe('');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('CVSS 99 is still rejected, not accepted or clamped', async () => {
    const { add } = await renderReady();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'QA clamped?' } });
    fireEvent.change(screen.getByLabelText('CVSS'), { target: { value: '99' } });
    fireEvent.click(add);
    // Wait for the add attempt to land, then assert nothing was added.
    // This guard must pass on pristine AND cured — it does not depend on
    // the inline message (the previous draft awaited the alert, which
    // cannot exist on pristine, so the guard itself failed there).
    await waitFor(() => expect(addCalls()).toHaveLength(1));
    expect(screen.queryByText('QA clamped?')).not.toBeInTheDocument();
    expect(vulns).toHaveLength(0);
  });

  it('a blank-CVSS add with a title still works', async () => {
    const { add } = await renderReady();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'QA no-cvss vuln' } });
    fireEvent.click(add);
    await waitFor(() => expect(screen.getByText('QA no-cvss vuln')).toBeInTheDocument());
    expect(addCalls()).toHaveLength(1);
    expect(addCalls()[0][2]).toEqual({ cveId: '', title: 'QA no-cvss vuln', cvss: undefined });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

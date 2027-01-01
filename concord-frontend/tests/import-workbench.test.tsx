/// <reference types="@testing-library/jest-dom/vitest" />
// The Import workbench, tab by tab, against its real server code.
import React from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { didAll, loadServer, settle, show, sound } from './helpers/real-server';
import { ImportParityWorkbench } from '@/components/import/ImportParityWorkbench';

await loadServer('importdomain');

const CSV = 'name,age\nAda,37\nLin,old';
const type = (placeholder: string | RegExp, value: string) => act(async () => { fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } }); });
const choose = (from: string, value: string) => act(async () => { fireEvent.change(screen.getByDisplayValue(from), { target: { value } }); });
const press = async (name: string | RegExp) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); await settle(); };
const rows = (value: string) => type(/^\[\{"name":"Ada"/, value);

beforeEach(async () => { show(<ImportParityWorkbench />); await settle(); });

describe('import workbench', () => {
  it('works out columns, and says so when nothing can be read', async () => {
    await press('Infer Schema');
    expect(screen.getByText(/Could not parse any rows/)).toBeVisible();
    await rows(CSV);
    await press('Infer Schema');
    expect(screen.getByText('2 columns inferred from 2 rows')).toBeVisible();
    sound();
  });

  it('flags a bad cell, takes the correction and commits', async () => {
    await press(/correct/i);
    await rows(CSV);
    await type('{"name":{"type":"string","required":true}}', 'not json');
    await press('Start Correction Session');
    expect(screen.getByText(/Schema must be valid JSON/)).toBeVisible();
    await type('{"name":{"type":"string","required":true}}', '{"age":{"type":"number"}}');
    await type('Session name (optional)', 'Guests');
    await press('Start Correction Session');
    expect(screen.getByText('1 valid · 1 need fixing')).toBeVisible();
    await press('Commit');
    expect(screen.getByText(/1 rows still have errors/)).toBeVisible();
    await act(async () => { fireEvent.change(screen.getByDisplayValue('old'), { target: { value: '41' } }); });
    await settle();
    expect(screen.getByText('2 valid · 0 need fixing')).toBeVisible();
    await press('Commit');
    expect(screen.getByText('committed')).toBeVisible();
    didAll('startCorrectionSession', 'correctCell', 'commitCorrectionSession');
    sound();
  });

  it('applies the rules it is given', async () => {
    await press(/rules/i);
    await rows('name,age\nAda,37');
    await press('Apply Rules');
    expect(screen.getByText('Add at least one transform rule.')).toBeVisible();
    await press('Add rule');
    await type('field', 'name');
    await act(async () => { fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'find_replace' } }); });
    await type('find', 'Ada');
    await type('replace', 'Grace');
    await press('Apply Rules');
    expect(screen.getByText('1 rows after transform')).toBeVisible();
    expect(screen.getByRole('cell', { name: 'Grace' })).toBeVisible();
    await press('Delete');
    expect(screen.getByText(/No rules yet/)).toBeVisible();
    sound();
  });

  it('saves a connector and shows why one was refused', async () => {
    await press('Connectors');
    await press('Save Connector');
    expect(screen.getByText('Connector name is required.')).toBeVisible();
    await type('Connector name', 'Guest list');
    await type('Sheet ID (from the share URL)', 'abc123');
    await press('Save Connector');
    expect(screen.getByText('Guest list')).toBeVisible();
    expect(screen.getByText(/never fetched/)).toBeVisible();
    sound();
  });

  it('skips rows a schedule has already seen', async () => {
    await press(/schedule/i);
    await press('Run Sync');
    expect(screen.getByText('Select a schedule to run.')).toBeVisible();
    await type('Schedule name', 'Nightly');
    await type('Key field for de-dup (e.g. id)', 'id');
    await press('Create Schedule');
    await choose('Select schedule…', (screen.getByRole('option', { name: 'Nightly' }) as HTMLOptionElement).value);
    await type('Fetched rows — JSON array or CSV', 'id\n1\n2');
    await press('Run Sync');
    await type('Fetched rows — JSON array or CSV', 'id\n2\n3');
    await press('Run Sync');
    expect(screen.getByText('1 new')).toBeVisible();
    await press('enabled');
    expect(screen.getByRole('button', { name: 'disabled' })).toBeVisible();
    sound();
  });
});

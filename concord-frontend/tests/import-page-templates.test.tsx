/// <reference types="@testing-library/jest-dom/vitest" />
import React from 'react';
import { expect, it } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { did, loadServer, settle, show } from './helpers/real-server';
import ImportPage from '@/app/lenses/import/page';

await loadServer('importdomain');

it('Import templates opens the saved templates, and the desk has no pretend restore', async () => {
  show(<ImportPage />);
  await settle();
  expect(screen.queryByText('Full System Restore')).toBeNull();
  expect(screen.getByLabelText('Choose a backup to restore')).toBeEnabled();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Import templates/ })); });
  expect(await screen.findByPlaceholderText('Template name')).toBeVisible();
  await settle();
  expect(did()).toContain('listTemplates');
}, 30_000);

/**
 * ConKay duct takeoff, full flow in the browser against a real backend with real auth.
 *
 * A member signs up, saves a shop chart (a fixture with made-up numbers, not reference
 * data) through /api/lens/run as themselves, opens /lenses/conkay?view=duct, and in the
 * panel: the chart picker defaults to that shop chart; they fill the job, add a piece,
 * run, see the flat-pattern SVG, download the DXF and CSV, print the job sheet, and save
 * the three outputs. The saved DTUs are then read back through the API as the same user.
 *
 * A second test picks a reference chart and checks its label on the result. It runs only
 * when the backend has reference duct data loaded; otherwise it checks that the panel says
 * no reference chart is loaded instead of offering one.
 *
 * Runs only when CONCORD_E2E_CONKAY_DUCT=1 (needs the frontend at BASE_URL and the backend
 * at E2E_API_URL, or behind BASE_URL's /api rewrite).
 */
import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const API = process.env.E2E_API_URL || BASE;
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0 Safari/537.36';
const H = { 'user-agent': UA, 'content-type': 'application/json' };

test.skip(process.env.CONCORD_E2E_CONKAY_DUCT !== '1', 'set CONCORD_E2E_CONKAY_DUCT=1 with the frontend and backend running');

const CHART = {
  name: 'E2E fixture galvanized chart',
  material: 'galvanized steel',
  units: { thickness: 'in', weightPerArea: 'lb/ft²' },
  source: { kind: 'shop', citation: 'fixture: not real data' },
  rows: [{ gauge: '24', thickness: 0.025, weightPerArea: 1.156, minInsideRadius: 0.03, kFactor: 0.44 }],
  ductConstruction: { pressureUnits: 'in.wg', rows: [{ shape: 'rect', pressureClass: 2, maxSize: 30, gauge: '24' }] },
};

async function lens(page: Page, name: string, input: Record<string, unknown>) {
  const r = await page.request.post(`${API}/api/lens/run`, { headers: H, data: { domain: 'conkay_sheetmetal', name, input } });
  return r.json();
}

async function signUp(page: Page, prefix: string) {
  const user = `${prefix}${Date.now().toString(36)}`;
  const reg = await page.request.post(`${API}/api/auth/register`, { headers: H, data: { username: user, email: `${user}@example.com`, password: 'Duct-Pass-12345!', dateOfBirth: '1990-01-01' } });
  expect((await reg.json()).ok).toBe(true);
  return user;
}

async function fill(page: Page, values: Record<string, string>) {
  for (const [id, v] of Object.entries(values)) {
    const el = page.getByTestId(id);
    if (await el.evaluate((n) => n.tagName === 'SELECT')) await el.selectOption(v); else await el.fill(v);
  }
}

test('shop chart → job → piece → run → SVG, DXF, CSV, job sheet → saved as the user', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium is verified');
  test.setTimeout(180_000);
  await signUp(page, 'duct');

  const saved = await lens(page, 'save-table', { table: CHART });
  expect(saved.ok, JSON.stringify(saved)).toBe(true);
  const tableId = saved.result.tableId as string;
  expect(tableId).toBeTruthy();

  await page.goto(`${BASE}/lenses/conkay?view=duct`);
  const chart = page.getByTestId('duct-chart');
  await expect(chart).toHaveValue(`shop:${tableId}`, { timeout: 60_000 });
  await expect(page.getByTestId('duct-reference-label')).toHaveCount(0);

  await fill(page, {
    'duct-title': 'E2E job',
    'duct-job-pressureClass': '2',
    'duct-job-seam.type': 'snap_lock', 'duct-job-seam.pocket': '0.5', 'duct-job-seam.flange': '0.25',
    'duct-job-connector.type': 'slip_drive', 'duct-job-connector.endAllowance': '0.5',
    'duct-job-stock.width': '48', 'duct-job-stock.length': '120',
  });
  await page.getByTestId('duct-add-kind').selectOption('rect_straight');
  await page.getByTestId('duct-add-piece').click();
  await fill(page, { 'duct-piece-1-width': '24', 'duct-piece-1-height': '12', 'duct-piece-1-length': '60', 'duct-piece-1-label': 'trunk' });
  await page.getByTestId('duct-run').click();

  const result = page.getByTestId('duct-result');
  await expect(result).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('duct-result-label')).toHaveCount(0); // a shop chart carries no reference label
  await expect(result).toContainText('E2E fixture galvanized chart');
  await expect(page.getByTestId('duct-to-confirm')).toContainText('pressure class');
  await expect(page.getByTestId('duct-to-confirm')).toContainText('2 in.wg');
  await expect(page.getByTestId('duct-totals')).toContainText('sheets');
  await expect(page.getByTestId('duct-assumptions')).toContainText('inside dimensions');

  // The SVG renders as an image.
  const svg = page.getByTestId('duct-svg');
  await expect(svg).toHaveAttribute('src', /^data:image\/svg\+xml/);
  expect(await svg.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);

  // DXF and CSV download with the server's content.
  const [dxf] = await Promise.all([page.waitForEvent('download'), page.getByTestId('duct-download-dxf').click()]);
  expect(dxf.suggestedFilename()).toBe('e2e-job-flat-patterns.dxf');
  expect(await readFile((await dxf.path())!, 'utf8')).toMatch(/AC1009/);
  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByTestId('duct-download-csv').click()]);
  expect(csv.suggestedFilename()).toBe('e2e-job-cut-list.csv');
  const csvText = await readFile((await csv.path())!, 'utf8');
  expect(csvText).toMatch(/^piece,label,kind,part,qty/);
  expect(csvText).toContain('trunk');

  // The job sheet is in the frame and prints without error.
  const sheet = page.frameLocator('[data-testid="duct-job-sheet"]');
  await expect(sheet.locator('body')).toContainText('E2E job: job sheet');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.evaluate(() => { const f = document.querySelector<HTMLIFrameElement>('[data-testid="duct-job-sheet"]'); if (f?.contentWindow) f.contentWindow.print = () => { (window as unknown as { __printed?: number }).__printed = 1; }; });
  await page.getByTestId('duct-print').click();
  expect(await page.evaluate(() => (window as unknown as { __printed?: number }).__printed)).toBe(1);
  expect(errors).toEqual([]);

  // Save: three private DTUs, read back as the same user with the same content.
  await page.getByTestId('duct-save').click();
  const list = page.getByTestId('duct-saved');
  await expect(list.locator('li')).toHaveCount(3, { timeout: 60_000 });
  const ids = (await list.locator('li .font-mono').allTextContents()).map((s) => s.trim());
  for (const id of ids) {
    const r = await page.request.post(`${API}/api/lens/run`, { headers: H, data: { domain: 'dtu', name: 'get', input: { id } } });
    const body = await r.json();
    const dtu = body.result?.dtu ?? body.dtu;
    expect(dtu?.meta?.conkaySheetmetalOutput?.chart?.source?.citation, JSON.stringify(body).slice(0, 300)).toBe('fixture: not real data');
  }
});

test('reference chart: labelled on the result when loaded, never offered when not', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium is verified');
  test.setTimeout(120_000);
  await signUp(page, 'dref');
  const listed = await lens(page, 'duct-charts', {});
  expect(listed.ok).toBe(true);
  await page.goto(`${BASE}/lenses/conkay?view=duct`);
  const chart = page.getByTestId('duct-chart');
  await expect(chart).toBeVisible({ timeout: 60_000 });
  await expect(chart).toHaveValue(''); // no shop chart: nothing is picked for the user

  if (!listed.result.reference.available) {
    await expect(page.getByTestId('duct-no-reference')).toContainText(listed.result.reference.reason);
    await expect(chart.locator('option[value^="ref:"]')).toHaveCount(0);
    return;
  }
  const ref = listed.result.reference.charts[0];
  await chart.selectOption(`ref:${ref.id}`);
  await expect(page.getByTestId('duct-reference-label')).toContainText(ref.label);
  await fill(page, {
    'duct-job-pressureClass': String((ref.coverage.round ?? ref.coverage.rect).pressureClasses[0]),
    'duct-job-seam.type': 'snap_lock', 'duct-job-seam.pocket': '0.5', 'duct-job-seam.flange': '0.25',
    'duct-job-connector.type': 'slip_drive', 'duct-job-connector.endAllowance': '0.5',
    'duct-job-stock.width': '48', 'duct-job-stock.length': '120',
  });
  // Beyond the reference's largest size: asks for a shop chart, never extrapolates.
  const round = Boolean(ref.coverage.round);
  const max = (round ? ref.coverage.round : ref.coverage.rect).maxSizeIn;
  await page.getByTestId('duct-add-kind').selectOption(round ? 'round_straight' : 'rect_straight');
  await page.getByTestId('duct-add-piece').click();
  await fill(page, round
    ? { 'duct-piece-1-diameter': String(max + 2), 'duct-piece-1-length': '60' }
    : { 'duct-piece-1-width': String(max + 2), 'duct-piece-1-height': '8', 'duct-piece-1-length': '60' });
  await page.getByTestId('duct-run').click();
  await expect(page.getByTestId('duct-needs')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('duct-result')).toHaveCount(0);

  // At the reference's largest size: a result, labelled as reference values everywhere it shows.
  // A reference chart has no brake radius or K-factor, so the user enters their own.
  await page.getByTestId(round ? 'duct-piece-1-diameter' : 'duct-piece-1-width').fill(String(max));
  await fill(page, { 'duct-job-bend.insideRadius': '0.03', 'duct-job-bend.kFactor': '0.44' });
  await page.getByTestId('duct-run').click();
  await expect(page.getByTestId('duct-result-label')).toHaveText(ref.label, { timeout: 60_000 });
  await expect(page.getByTestId('duct-to-confirm')).toContainText('shop chart');
  await expect(page.getByTestId('duct-assumptions')).toContainText(ref.label);
  await expect(page.frameLocator('[data-testid="duct-job-sheet"]').locator('body')).toContainText(ref.label);
  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByTestId('duct-download-csv').click()]);
  expect((await readFile((await csv.path())!, 'utf8')).split('\n')[0]).toContain(ref.label);
});

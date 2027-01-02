import { devices, expect, test, type Page } from '@playwright/test';
import QRCode from 'qrcode';

async function signedOut(page: Page) {
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({ status: 401, contentType: 'application/json', body: '{"ok":false}' }),
  );
  const qr = await QRCode.toString('https://concord-os.org/download?from=qr', {
    type: 'svg',
    margin: 1,
    width: 440,
  });
  await page.route('**/api/pwa/download-qr.svg', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: qr,
    }),
  );
}

test('WebKit 390: public download page renders the iOS install flow', async ({
  browser,
  browserName,
}, testInfo) => {
  test.skip(browserName !== 'webkit', 'WebKit mobile capture');
  const context = await browser.newContext({
    ...devices['iPhone 13'],
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await signedOut(page);
  await page.goto(
    '/download?pair=ABCD-EFGH-JK23&next=%2Flenses%2Fchat%3Fthread%3Dmobile',
  );
  await expect(page.getByTestId('download-page')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Install Concord');
  await expect(page.getByText('Choose Add to Home Screen.')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Sign-in code' })).toHaveValue(
    'ABCD-EFGH-JK23',
  );
  await page.screenshot({
    path: testInfo.outputPath('download-webkit-390.png'),
    fullPage: false,
  });
  await context.close();
});

test('Chromium: captures 390 and 1440 install-page screenshots', async ({
  page,
  browserName,
}, testInfo) => {
  test.skip(browserName !== 'chromium', 'Chromium responsive captures');
  await signedOut(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/download?pair=ABCD-EFGH-JK23&next=%2Fhub');
  await expect(page.getByTestId('download-page')).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath('download-chromium-390.png'),
    fullPage: false,
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath('download-desktop-1440.png'),
    fullPage: false,
  });
});

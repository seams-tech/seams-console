import { expect, test, type Browser, type Page, type Request } from '@playwright/test';
import { openCheckoutConsole, type CheckoutConsole } from '../../helpers/checkoutConsole.fixtures';

// Each Wallet page names its own project and environment in its requests. The dashboard stores
// its selection for all tabs, so another tab can change the stored one while a page is open.

let shop: CheckoutConsole;

test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

// eslint-disable-next-line no-empty-pattern -- Playwright gives the test info after the fixtures.
test.beforeAll(async ({}, testInfo) => {
  testInfo.setTimeout(120_000);
  shop = await openCheckoutConsole({ cacheDir: testInfo.outputPath('vite'), service: null });
});

test.afterAll(async () => {
  await shop?.close();
});

/** The owner opens a page; each request of the page to the Console is kept. */
async function open(browser: Browser, pathname: string): Promise<{ page: Page; sent: Request[] }> {
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await shop.openAs(context, 'owner');
  page.setDefaultTimeout(30_000);
  const sent: Request[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/console/')) sent.push(request);
  });
  await page.goto(shop.href(pathname));
  return { page, sent };
}

/** Another tab selects another environment, and the dashboard stores it. */
async function selectInAnotherTab(page: Page): Promise<void> {
  await page.evaluate(() => {
    const key = 'seams-dashboard-ui-state-v1';
    const stored = JSON.parse(localStorage.getItem(key) ?? '{}');
    const selectedContext = { ...stored.selectedContext, environment: 'env-of-another-tab' };
    localStorage.setItem(key, JSON.stringify({ ...stored, selectedContext }));
  });
}

const sentTo = (path: string) => (request: Request) => new URL(request.url()).pathname === path;

/** The environments that the Wallet requests named. */
const environmentsOf = (sent: readonly Request[]) =>
  new Set(sent.map((request) => request.headers()['x-console-environment-id']).filter(Boolean));

test('the wallet list searches its own environment after another tab selects another', async ({
  browser,
}) => {
  const { page, sent } = await open(browser, '/dashboard/wallets-list');
  const search = page.getByRole('searchbox', { name: 'Search wallets' });
  await expect(search).toBeEditable();
  await expect.poll(() => sent.some(sentTo('/console/wallets'))).toBe(true);

  await selectInAnotherTab(page);
  const searched = page.waitForRequest(sentTo('/console/wallets/search'));
  await search.fill('ab');
  expect((await searched).headers()['x-console-environment-id']).toBe(shop.environment);
  expect(environmentsOf(sent)).toEqual(new Set([shop.environment]));
});

test('the derivation-root page reads its own environment after another tab selects another', async ({
  browser,
}) => {
  const { page, sent } = await open(browser, '/dashboard/derivation-root');
  // This Console has no tenant root service, so the page offers to read the status again.
  const refresh = page.getByRole('button', { name: 'Try again' });
  await expect(refresh).toBeEnabled();
  const status = sentTo('/console/tenant-root/security/status');
  const before = sent.filter(status).length;

  await selectInAnotherTab(page);
  const read = page.waitForRequest(status);
  await refresh.click();
  expect((await read).headers()['x-console-environment-id']).toBe(shop.environment);
  expect(sent.filter(status).length).toBeGreaterThan(before);
  expect(environmentsOf(sent)).toEqual(new Set([shop.environment]));
});

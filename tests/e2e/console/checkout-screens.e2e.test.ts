import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import {
  openCheckoutConsole,
  readText,
  serveLocal,
  type CheckoutConsole,
  type CheckoutMember,
} from '../../helpers/checkoutConsole.fixtures';

// The checkout screens of the Console, from the page to the calls that the checkout service gets.
// The service is a stand-in with the routes and the rules of the operator API of `@seams/checkout`.

const TOKEN = 'operator-token-of-the-screens-run-00000001';
const MINUTE = 60_000;
const NOW = Date.now();
const PAGE = 50;

type Refund = {
  id: string;
  reference: string;
  amount: number;
  state: 'pending' | 'succeeded' | 'failed';
  createdAtMs: number;
};

type Order = ReturnType<typeof makeOrder>;

function makeOrder(reference: string, amount: number, createdAtMs: number) {
  return {
    id: `ord-${reference}`,
    reference,
    state: 'paid',
    currency: 'JPY',
    amount,
    lines: [{ name: 'Baumkuchen', unitAmount: amount, quantity: 1 }],
    shippingAmount: 0,
    customerEmail: 'buyer@example.com' as string | null,
    refundedAmount: 0,
    refunds: [] as Refund[],
    needsReview: false,
    disputed: false,
    expiresAtMs: createdAtMs + 60 * MINUTE,
    createdAtMs,
    attempts: [
      {
        id: `att-${reference}`,
        method: 'card',
        rail: 'stripe',
        state: 'succeeded',
        failure: null,
        createdAtMs,
      },
    ],
  };
}

type ServiceAnswer = { readonly status: number; readonly body: unknown };

function refuse(status: number, code: string, message: string): ServiceAnswer {
  return { status, body: { error: { code, message } } };
}

/** A checkout service of one project, in memory. */
async function startService() {
  const orders: Order[] = [];
  const unexpected = new Map<string, unknown[]>();
  const reviewVersions = new Map<string, number>();
  const toDecide = new Set<string>();
  const accounts = new Map<string, Record<string, string>>();
  const changes: { readonly path: string; readonly body: any }[] = [];
  const state = {
    config: null as any,
    /** The version of the settings: 0 before the first save, and one more for each save. */
    version: 0,
    secrets: 0,
    loseAnswers: 0,
    paths: new Set<string>(),
    /** The next read of one order waits for this. It answers with the order of the request's time. */
    heldRead: null as Promise<void> | null,
  };

  function settle(order: Order): void {
    const done = order.refunds.filter((refund) => refund.state === 'succeeded');
    order.refundedAmount = done.reduce((sum, refund) => sum + refund.amount, 0);
    if (order.refundedAmount > 0)
      order.state = order.refundedAmount === order.amount ? 'refunded' : 'partially_refunded';
  }

  function refund(order: Order, body: any): ServiceAnswer {
    const existing = order.refunds.find((made) => made.reference === body.reference);
    if (existing && existing.amount !== body.amount)
      return refuse(409, 'reference_reused', 'Another refund has this reference');
    if (existing && toDecide.has(body.reference))
      return refuse(409, 'refund_not_possible', 'Set the result in the Console');
    if (!existing) {
      order.refunds.push({
        id: `ref-${order.refunds.length + 1}`,
        reference: body.reference,
        amount: body.amount,
        state: 'succeeded',
        createdAtMs: NOW,
      });
    }
    settle(order);
    return { status: 200, body: order };
  }

  function answerOrder(method: string, order: Order, action: string, body: any): ServiceAnswer {
    if (method === 'GET') {
      const pending = order.refunds.map(({ reference }) => reference);
      return {
        status: 200,
        body: {
          order,
          unexpectedPayments: unexpected.get(order.id) ?? [],
          refundsToDecide: pending.filter((reference) => toDecide.has(reference)),
          reviewVersion: reviewVersions.get(order.id) ?? 0,
          // As KOMOJU: only the provider refunds a store payment or a bank transfer.
          refundAtProvider: order.attempts.some(
            ({ state, rail, method }) =>
              state === 'succeeded' &&
              rail === 'komoju' &&
              ['konbini', 'bank_transfer', 'pay_easy'].includes(method),
          ),
        },
      };
    }
    if (action === 'refunds') return refund(order, body);
    if (action === 'provider-refunds') {
      const reference = `provider:${body.providerRefundId}`;
      const existing = order.refunds.find((made) => made.reference === reference);
      if (existing && existing.amount !== body.amount)
        return refuse(409, 'reference_reused', 'Another refund has this reference');
      if (!existing) {
        const id = `ref-${order.refunds.length + 1}`;
        order.refunds.push({
          id,
          reference,
          amount: body.amount,
          state: 'succeeded',
          createdAtMs: NOW,
        });
      }
      // As the checkout: a record whose end was lost ends with the repeat.
      if (existing?.state === 'pending') existing.state = 'succeeded';
      settle(order);
      return { status: 200, body: order };
    }
    if (action === 'refund-result') {
      toDecide.delete(body.reference);
      order.refunds.find(({ reference }) => reference === body.reference)!.state = body.state;
      settle(order);
      return { status: 200, body: order };
    }
    if (body.reviewVersion !== (reviewVersions.get(order.id) ?? 0))
      return refuse(409, 'review_outdated', 'The order changed after the review was read');
    order.needsReview = false;
    return { status: 200, body: order };
  }

  function answer(method: string, url: URL, body: any): ServiceAnswer {
    const [, , , project = '', area, id, action = ''] = url.pathname.split('/');
    state.paths.add(decodeURIComponent(project));
    if (method !== 'GET') changes.push({ path: url.pathname.split('/').slice(4).join('/'), body });
    if (!area && method === 'GET') {
      const rails = { stripe: ['card', 'konbini'], komoju: ['card', 'konbini', 'paypay'] };
      return {
        status: 200,
        body: {
          projectId: project,
          config: state.config,
          configVersion: state.version,
          rails: Object.entries(rails).map(([rail, methods]) => ({
            rail,
            methods,
            webhookUrl: `https://checkout.example.com/checkout/webhooks/${rail}/${project}`,
          })),
          accounts: [...accounts].map(([rail, { publishableKey }]) => ({
            rail,
            public: { publishableKey },
          })),
        },
      };
    }
    if (!area) {
      // As the checkout: a save names the version that it read, and an older one is refused.
      const { configVersion, ...config } = body;
      if (!Number.isInteger(configVersion))
        return refuse(400, 'invalid_request', 'A change has the configVersion that it read');
      if (configVersion !== state.version)
        return refuse(409, 'config_outdated', 'The configuration changed after it was read');
      const eventSecret = state.version === 0 ? `ces_${++state.secrets}` : null;
      state.config = config;
      state.version += 1;
      return {
        status: 200,
        body: { projectId: project, config, configVersion: state.version, eventSecret },
      };
    }
    if (area === 'event-secret')
      return { status: 200, body: { projectId: project, eventSecret: `ces_${++state.secrets}` } };
    if (area === 'rails') {
      if (!body.restrictedKey?.startsWith('rk_'))
        return refuse(400, 'invalid_request', 'The checkout accepts only a restricted key');
      accounts.set(id!, body);
      return { status: 200, body: { projectId: project, rail: id } };
    }
    if (!id) {
      const before = url.searchParams.get('before');
      const start = before ? orders.findIndex((order) => order.id === before) + 1 : 0;
      const reviews = url.searchParams.get('needsReview') === '1';
      const listed = orders.slice(start).filter((order) => !reviews || order.needsReview);
      return { status: 200, body: { orders: listed.slice(0, PAGE) } };
    }
    const order = orders.find((candidate) => candidate.id === id);
    if (!order) return refuse(404, 'not_found', 'No such order');
    return answerOrder(method, order, action, body);
  }

  const server = await serveLocal(async (request, response) => {
    const sent = await readText(request);
    const allowed = request.headers.authorization === `Bearer ${TOKEN}`;
    const { status, body } = allowed
      ? answer(request.method!, new URL(request.url!, 'http://x'), sent ? JSON.parse(sent) : null)
      : refuse(401, 'unauthorized', 'The credential is not valid');
    if (request.method !== 'GET' && state.loseAnswers > 0) {
      state.loseAnswers -= 1;
      request.socket.destroy();
      return;
    }
    const text = JSON.stringify(body);
    const held = state.heldRead;
    if (held && request.method === 'GET' && /\/orders\/[^/]+$/.test(request.url!)) {
      state.heldRead = null;
      await held;
    }
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(text);
  });

  /** Money that no order waited for arrived, as a late webhook reports it. */
  function receive(order: Order, amount: number): void {
    const payments = unexpected.get(order.id) ?? [];
    payments.push({
      payment_id: `une-${payments.length + 1}`,
      rail_id: 'komoju',
      rail_ref: 'p1',
      amount,
      currency: 'JPY',
      reason: 'attempt_not_active',
      place: null,
      created_at_ms: NOW,
    });
    unexpected.set(order.id, payments);
    reviewVersions.set(order.id, payments.length);
    order.needsReview = true;
  }

  /** Another member saves settings, so they get the next version. */
  function saveAsAnother(config: unknown): void {
    state.config = config;
    state.version += 1;
  }

  return { orders, toDecide, accounts, changes, state, receive, saveAsAnother, ...server };
}

type Service = Awaited<ReturnType<typeof startService>>;

let service: Service;
let shop: CheckoutConsole;

test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

// eslint-disable-next-line no-empty-pattern -- Playwright gives the test info after the fixtures.
test.beforeAll(async ({}, testInfo) => {
  testInfo.setTimeout(120_000);
  service = await startService();
  shop = await openCheckoutConsole({
    cacheDir: testInfo.outputPath('vite'),
    service: { origin: service.origin, token: TOKEN },
  });
});

test.afterAll(async () => {
  await shop?.close();
  await service?.close();
});

async function open(browser: Browser, member: CheckoutMember, pathname: string): Promise<Page> {
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await shop.openAs(context, member);
  page.setDefaultTimeout(30_000);
  await page.goto(shop.href(pathname));
  return page;
}

const visible = (locator: Locator) => expect(locator).toBeVisible({ timeout: 30_000 });
const button = (page: Page | Locator, name: string) => page.getByRole('button', { name });

test('an owner makes the checkout of an environment and connects an account', async ({
  browser,
}) => {
  const page = await open(browser, 'owner', '/dashboard/checkout/settings');
  // The settings form. After the first save the page also shows the look of the checkout.
  const settingsForm = page.locator('form', {
    has: page.getByRole('heading', { name: 'Methods' }),
  });
  await expect(button(page, 'Connect Stripe')).toBeDisabled({ timeout: 60_000 });
  await page.getByLabel('Provider of Card payments').selectOption('Stripe');
  await visible(page.getByText('Not shown to customers: Stripe is not connected.'));

  // Two wrong fields, then the first save. It needs the owner's passkey, and shows the secret once.
  await page.getByLabel('Event URL of your server').fill('http://shop.example.com');
  await page.getByLabel('Days that a voucher stays payable').fill('61');
  await button(settingsForm, 'Save with passkey').click();
  await visible(page.getByText('Enter a URL that starts with https://.'));
  await visible(page.getByText('Enter a whole number of days from 1 to 60.'));
  expect(service.changes).toEqual([]);
  await page.getByLabel('Event URL of your server').fill(' https://shop.example.com/events ');
  await page.getByLabel('Days that a voucher stays payable').fill('7');
  // Another member makes the checkout while the owner uses the passkey, so the save stops.
  const someone = { routing: {}, eventUrl: null };
  const passkey = '**/console/step-up/webauthn/*/verify';
  await page.route(passkey, async (request) => {
    if (service.state.version === 0) service.saveAsAnother(someone);
    await request.continue();
  });
  await button(settingsForm, 'Save with passkey').click();
  await visible(page.getByText('Another member changed these settings.'));
  expect(service.state.config).toBe(someone);
  await page.unroute(passkey);
  service.state.config = null;
  service.state.version = 0;
  await button(settingsForm, 'Save with passkey').click();
  const dialog = page.getByRole('dialog');
  await visible(dialog.getByText('ces_1'));
  await page.keyboard.press('Escape');
  await visible(dialog.getByText('ces_1'));
  // The page tells the browser to ask before a reload or a closed tab loses the secret.
  const asksBeforeLeaving = () =>
    page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
  expect(await asksBeforeLeaving()).toBe(true);
  await button(dialog, 'I saved it').click();
  expect(await asksBeforeLeaving()).toBe(false);
  const config = { routing: { card: 'stripe' }, eventUrl: 'https://shop.example.com/events' };
  // The first save was refused: the other member's checkout had version 1.
  const save = { path: '', body: { ...config, voucherDays: 7, configVersion: 0 } };
  expect(service.changes).toEqual([save, save]);

  // The owner changes a method, and another member saves meanwhile. A new read of the page keeps
  // the owner's change, and the save never undoes the other member's change.
  const route = page.getByLabel('Provider of PayPay payments');
  await route.selectOption('KOMOJU');
  const other = {
    ...service.state.config,
    eventUrl: 'https://shop.example.com/other-events',
    identity: { issuer: 'https://login' },
  };
  service.saveAsAnother(other);

  await button(page, 'Connect Stripe').click();
  await visible(dialog.getByText('https://checkout.example.com/checkout/webhooks/stripe/'));
  await dialog.getByLabel('Publishable key').fill(' pk_test_abcdefgh8sK2 ');
  await dialog.getByLabel('Restricted key').fill('sk_test_wrong');
  await dialog.getByLabel('Webhook signing secret').fill(' whsec_1 ');
  await button(dialog, 'Connect with passkey').click();
  await visible(dialog.getByText('The checkout accepts only a restricted key'));
  await dialog.getByLabel('Restricted key').fill(' rk_test_right ');
  await button(dialog, 'Connect with passkey').click();
  await visible(page.getByText('pk_test_…8sK2'));
  await expect(page.getByText('Not shown to customers: Stripe is not connected.')).toHaveCount(0);
  expect(service.accounts.get('stripe')).toEqual({
    publishableKey: 'pk_test_abcdefgh8sK2',
    restrictedKey: 'rk_test_right',
    webhookSecret: 'whsec_1',
  });

  await expect(route).toHaveValue('komoju');
  await button(settingsForm, 'Save with passkey').click();
  await visible(page.getByText('Another member changed these settings.'));
  expect(service.state.config).toBe(other);

  // The answer of a save is lost, and the save was made. The page says that it cannot know, and a
  // new read shows the save. A save keeps the settings that the form does not show.
  await page.reload();
  await route.selectOption('KOMOJU');
  service.state.loseAnswers = 1;
  await button(settingsForm, 'Save with passkey').click();
  const unknown = 'There was no answer, so the change can be made or not made.';
  await visible(page.getByText(unknown));
  // The same save again is refused, because the lost save was made. That save can be the page's
  // own, so the page still says that it cannot know.
  const sent = service.changes.length;
  await button(settingsForm, 'Save with passkey').click();
  await expect.poll(() => service.changes.length).toBe(sent + 1);
  await expect(settingsForm.getByRole('alert')).toContainText(unknown);
  await expect(page.getByText('Another member changed these settings.')).toHaveCount(0);
  await page.reload();
  await expect(route).toHaveValue('komoju');
  await button(settingsForm, 'Save with passkey').click();
  await visible(settingsForm.getByText('Saved.'));
  expect(service.state.config).toEqual({
    routing: { card: 'stripe', paypay: 'komoju' },
    eventUrl: 'https://shop.example.com/other-events',
    voucherDays: 7,
    identity: { issuer: 'https://login' },
  });

  // The read after a save gets no answer, so the page keeps the settings that it shows. The form
  // has the version of its own save, and the next save is not taken for the change of another.
  let readLost = false;
  await page.route('**/console/checkout', async (request) => {
    if (readLost || request.request().method() !== 'GET') return request.continue();
    readLost = true;
    return request.abort();
  });
  const days = page.getByLabel('Days that a voucher stays payable');
  await days.fill('9');
  await button(settingsForm, 'Save with passkey').click();
  await expect.poll(() => readLost).toBe(true);
  await days.fill('10');
  await button(settingsForm, 'Save with passkey').click();
  await expect.poll(() => service.state.config.voucherDays).toBe(10);
  await visible(settingsForm.getByText('Saved.'));
  await page.unroute('**/console/checkout');

  // Another tab selects another environment. The requests of this page keep its environment.
  await page.evaluate(() => {
    const key = 'seams-dashboard-ui-state-v1';
    const stored = JSON.parse(localStorage.getItem(key) ?? '{}');
    const selectedContext = { ...stored.selectedContext, environment: 'env-of-another-tab' };
    localStorage.setItem(key, JSON.stringify({ ...stored, selectedContext }));
  });
  await button(page, 'Make a new secret').click();
  await button(dialog, 'Make it with passkey').click();
  await visible(dialog.getByText('ces_2'));
  await button(dialog, 'I saved it').click();

  // Each call went to the environment that the owner selected, and the log has no key.
  expect([...service.state.paths]).toEqual([shop.environment]);
  const events = await shop.auditEvents();
  expect(events.filter(({ action }) => action === 'checkout.rail.connect')).toHaveLength(2);
  expect(JSON.stringify(events)).not.toMatch(/rk_test|whsec_|ces_/);
});

test('an owner sets the look of the checkout, and the two forms of a page keep both saves', async ({
  browser,
}) => {
  const page = await open(browser, 'owner', '/dashboard/checkout/settings');
  const card = page.locator('form', {
    has: page.getByRole('heading', { name: 'Look of the checkout' }),
  });
  const accent = card.getByLabel('Accent color', { exact: true });
  const pay = card.locator('.checkout-theme-pay');
  await visible(accent);
  await expect(pay).toHaveCSS('background-color', 'rgb(31, 41, 55)');

  // A colour of another form is not sent. The preview follows the draft.
  await accent.fill('green');
  await button(card, 'Save with passkey').click();
  await visible(card.getByText('Enter a color as # and 3 or 6 hex digits'));
  await accent.fill('#2b7a52');
  await card.getByLabel(/^Corner radius/).fill('16');
  await card.getByLabel('Font', { exact: true }).selectOption('Georgia');
  await expect(pay).toHaveCSS('background-color', 'rgb(43, 122, 82)');
  await expect(pay).toHaveCSS('border-radius', '16px');

  // The owner also changes a method in the other form, and saves the look first. While that save
  // runs, the other form waits. The read after the save gets no answer. The other form still
  // saves on top of the look: the page took the new version from the answer of the save.
  const konbini = page.getByLabel('Provider of Konbini payments');
  await konbini.selectOption('KOMOJU');
  const routingForm = page.locator('form', { has: konbini });
  let release = (): void => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let readLost = false;
  await page.route('**/console/checkout', async (request) => {
    if (request.request().method() === 'PUT') {
      await held;
      return request.continue();
    }
    if (readLost) return request.continue();
    readLost = true;
    return request.abort();
  });
  await button(card, 'Save with passkey').click();
  await expect(button(routingForm, 'Save with passkey')).toBeDisabled();
  release();
  await visible(card.getByText('Saved.'));
  await expect.poll(() => readLost).toBe(true);
  const theme = { accent: '#2b7a52', radius: 16, fontFamily: 'Georgia' };
  expect(service.state.config.theme).toEqual(theme);
  await button(routingForm, 'Save with passkey').click();
  await visible(routingForm.getByText('Saved.'));
  expect(service.state.config).toMatchObject({ routing: { konbini: 'komoju' }, theme });
  await page.unroute('**/console/checkout');

  // Another member changes the look while the owner edits it: the owner's save is refused.
  await card.getByLabel(/^Button height/).fill('56');
  service.saveAsAnother({ ...service.state.config, theme: { accent: '#000000' } });
  await button(card, 'Save with passkey').click();
  await visible(card.getByText('Another member changed these settings.'));
  expect(service.state.config.theme).toEqual({ accent: '#000000' });

  // The Seams default sends no theme.
  await page.reload();
  await button(card, 'Reset to Seams default').click();
  await expect(pay).toHaveCSS('background-color', 'rgb(31, 41, 55)');
  await button(card, 'Save with passkey').click();
  await visible(card.getByText('Saved.'));
  expect(service.state.config).not.toHaveProperty('theme');
});

test('a member reads all orders in pages, and the filter stays on the way back', async ({
  browser,
}) => {
  for (let index = 0; index < PAGE + 5; index++)
    service.orders.push(makeOrder(`order-${100 - index}`, 1000 + index, NOW - index * MINUTE));
  const dollars = service.orders[1]!;
  Object.assign(dollars, { currency: 'USD', amount: 1250, customerEmail: null });
  Object.assign(service.orders[2]!, { state: 'open', attempts: [] });
  service.receive(service.orders[3]!, 1003);

  const page = await open(browser, 'viewer', '/dashboard/checkout/orders');
  const rows = page.getByRole('row');
  await expect(rows).toHaveCount(PAGE + 1, { timeout: 60_000 });
  await expect(rows.filter({ hasText: 'order-99' })).toContainText('$12.50');
  await expect(rows.filter({ hasText: 'order-98' })).toContainText('Open');
  await button(page, 'Show older orders').click();
  await expect(rows).toHaveCount(PAGE + 6);
  await expect(button(page, 'Show older orders')).toHaveCount(0);
  const names = await page.getByRole('cell').getByRole('link').allTextContents();
  expect(new Set(names).size).toBe(PAGE + 5);

  await page.getByLabel('Needs review only').check();
  await expect(rows).toHaveCount(2);
  await page.getByRole('link', { name: 'order-97' }).click();
  await visible(page.getByText('¥1,003 at KOMOJU'));
  // A viewer changes nothing.
  await expect(button(page, 'End review')).toHaveCount(0);
  await expect(button(page, 'Refund with passkey')).toHaveCount(0);
  await page.getByRole('link', { name: 'All orders' }).click();
  await expect(rows).toHaveCount(2);

  await page.goto(shop.href('/dashboard/checkout/settings'));
  await visible(page.getByText('Only an owner, or an admin who can manage projects'));
  await expect(page.getByLabel('Provider of Card payments')).toBeDisabled();
  await expect(page.getByRole('button', { name: /passkey|Connect|Replace|secret/ })).toHaveCount(0);
  await page.goto(shop.href('/dashboard/checkout/orders/ord-unknown'));
  await visible(page.getByText('This environment has no such order.'));
});

test('an editor refunds with a passkey, and a lost answer never refunds twice', async ({
  browser,
}) => {
  const [order, dollars] = service.orders as [Order, Order];
  const page = await open(browser, 'editor', `/dashboard/checkout/orders/${order.id}`);
  const amount = page.getByLabel('Amount, at most');
  const name = page.getByLabel('Your name for this refund');
  const send = button(page, 'Refund with passkey');
  await amount.waitFor({ timeout: 60_000 });
  service.changes.length = 0;
  for (const wrong of ['', '0', '1001', '1.5', '1,00', '-1', 'all']) {
    await amount.fill(wrong);
    await send.click();
    await expect(page.getByRole('alert')).toHaveText('Enter an amount from ¥1 to ¥1,000.');
  }
  await amount.fill('￥400');
  await send.click();
  await expect(page.getByRole('alert')).toHaveText('Enter a name for the refund.');
  expect(service.changes).toEqual([]);

  // The service makes the refund, and its answer is lost.
  service.state.loseAnswers = 1;
  await name.fill('return-1');
  await send.click();
  await expect(page.getByRole('alert')).toContainText('Send the same refund again');
  await visible(page.getByText('return-1'));
  // Another name would be a second refund, so the fields do not change until there is an answer.
  await expect(amount).toHaveValue('￥400');
  await expect(amount).toBeDisabled();
  await expect(name).toBeDisabled();
  // An answer that the page cannot read says nothing about the refund, so the fields stay.
  await page.route(
    '**/console/checkout/orders/*/refunds',
    (request) => request.fulfill({ json: { ok: true, checkout: {} } }),
    { times: 1 },
  );
  await send.click();
  await expect(send).toBeEnabled();
  await expect(amount).toBeDisabled();
  await expect(name).toBeDisabled();
  await send.click();
  await visible(page.getByText('The refund is complete.'));
  await expect(amount).toHaveValue('');
  await expect(amount).toBeEnabled();
  expect(order.refunds).toMatchObject([{ reference: 'return-1', amount: 400 }]);
  const sent = { path: `orders/${order.id}/refunds`, body: { reference: 'return-1', amount: 400 } };
  expect(service.changes).toEqual([sent, sent]);
  await visible(page.getByText('Refunded ¥400'));

  // A name of another refund would give that refund back, so it is not sent.
  await amount.fill('100');
  await name.fill('return-1');
  await send.click();
  await expect(page.getByRole('alert')).toContainText('already has a refund with this name');
  expect(service.changes).toHaveLength(2);

  await page.getByRole('link', { name: 'All orders' }).click();
  await page.getByRole('link', { name: dollars.reference }).click();
  await page.getByLabel('Amount, at most $12.50').fill('5.2');
  await name.fill('part');
  await send.click();
  await visible(page.getByText('Refunded $5.20'));
  expect(dollars.refunds).toMatchObject([{ amount: 520 }]);
});

test('an owner sets the result of a refund that the provider cannot find', async ({ browser }) => {
  const order = service.orders[5]!;
  const refund = { id: 'ref-1', reference: 'lost', amount: 300, createdAtMs: NOW };
  order.refunds.push({ ...refund, state: 'pending' });
  service.toDecide.add('lost');
  const page = await open(browser, 'owner', `/dashboard/checkout/orders/${order.id}`);
  await page.getByText('No result').waitFor({ timeout: 60_000 });
  await expect(page.getByLabel('Amount, at most ¥705')).toBeVisible();
  await button(page, 'Check again').click();
  await visible(page.getByText('Set the result in the Console'));
  await button(page, 'Set the result').click();
  const dialog = page.getByRole('dialog');
  await visible(dialog.getByText('Look for a refund of ¥300 in your Stripe dashboard'));
  service.changes.length = 0;
  await button(dialog, 'Set with passkey').click();
  await visible(dialog.getByText('Choose a result.'));
  expect(service.changes).toEqual([]);
  await dialog.getByLabel('The refund is not there').check();
  await button(dialog, 'Set with passkey').click();
  await expect(dialog).toHaveCount(0);
  expect(service.changes.at(-1)).toEqual({
    path: `orders/${order.id}/refund-result`,
    body: { reference: 'lost', state: 'failed' },
  });
  // The amount is free again, and the old message is gone.
  await expect(page.getByLabel('Amount, at most ¥1,005')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('an editor records a refund that only KOMOJU can make, and a lost answer counts it once', async ({
  browser,
}) => {
  const order = service.orders[6]!;
  Object.assign(order.attempts[0]!, { method: 'konbini', rail: 'komoju' });
  const page = await open(browser, 'editor', `/dashboard/checkout/orders/${order.id}`);
  await visible(page.getByText('KOMOJU cannot refund this payment through the checkout.'));
  await expect(button(page, 'Refund with passkey')).toHaveCount(0);
  await expect(page.getByLabel('Amount, at most ¥1,006')).toBeVisible();
  // The label names what is left, so it changes with each refund.
  const amount = page.getByLabel('Amount, at most');
  const id = page.getByLabel('KOMOJU refund ID');
  const send = button(page, 'Record with passkey');
  service.changes.length = 0;
  await amount.fill('300');
  await send.click();
  await expect(page.getByRole('alert')).toHaveText(
    'Enter the refund ID from the dashboard of the provider.',
  );
  expect(service.changes).toEqual([]);

  // The service makes the record, and its answer is lost. Another ID would be a second refund,
  // so the fields do not change, and the same record goes again.
  service.state.loseAnswers = 1;
  await id.fill(' rf_1 ');
  await send.click();
  await expect(page.getByRole('alert')).toContainText('Send the same record again');
  await expect(id).toBeDisabled();
  await expect(amount).toBeDisabled();
  await send.click();
  // The answer to the repeat opens the fields again, empty.
  await expect(id).toHaveValue('');
  await expect(id).toBeEnabled();
  await visible(page.getByText('Made at KOMOJU rf_1'));
  const record = { providerRefundId: 'rf_1', amount: 300 };
  expect(service.changes.map(({ path, body }) => [path, body])).toEqual([
    [`orders/${order.id}/provider-refunds`, record],
    [`orders/${order.id}/provider-refunds`, record],
  ]);
  expect(order.refunds).toMatchObject([{ reference: 'provider:rf_1', amount: 300 }]);
  await expect(page.getByLabel('Amount, at most ¥706')).toBeVisible();
  await expect(button(page, 'Check again')).toHaveCount(0);
  // The same ID again is not a new record.
  await amount.fill('100');
  await id.fill('rf_1');
  await send.click();
  await expect(page.getByRole('alert')).toHaveText(
    'This order already has a record of this refund ID.',
  );

  // A record whose end was lost stays pending, also after a reload. Check again sends the same
  // record, and that ends it.
  order.refunds.push({
    id: 'ref-lost',
    reference: 'provider:rf_7',
    amount: 200,
    state: 'pending',
    createdAtMs: NOW,
  });
  await page.reload();
  service.changes.length = 0;
  await button(page, 'Check again').click();
  await expect.poll(() => order.refunds.at(-1)?.state).toBe('succeeded');
  await expect(page.getByRole('button', { name: /^(Check again|Working)/ })).toHaveCount(0);
  await visible(page.getByText('Made at KOMOJU rf_7'));
  expect(service.changes.map(({ path, body }) => [path, body])).toEqual([
    [`orders/${order.id}/provider-refunds`, { providerRefundId: 'rf_7', amount: 200 }],
  ]);
  const events = await shop.auditEvents();
  expect(events.filter(({ action }) => action === 'checkout.order.provider_refund')).toHaveLength(
    3,
  );
});

test('a review ends only for the money that the member saw', async ({ browser }) => {
  const order = service.orders[3]!;
  const page = await open(browser, 'editor', `/dashboard/checkout/orders/${order.id}`);
  const end = button(page, 'End review');
  await end.waitFor({ timeout: 60_000 });
  service.receive(order, 777);
  await end.click();
  await visible(page.getByText('The order changed after you read it.'));
  await visible(page.getByText('¥777 at KOMOJU'));
  await expect(end).toBeEnabled();
  await end.click();
  await visible(page.getByText('Money that arrived beside the order'));
  await visible(page.getByText('¥777 at KOMOJU'));
  await expect(end).toHaveCount(0);
  expect(order.needsReview).toBe(false);
});

test('an answer that comes late never brings back an order that changed', async ({ browser }) => {
  const order = service.orders[4]!;
  service.receive(order, 500);
  const page = await open(browser, 'editor', `/dashboard/checkout/orders/${order.id}`);
  const end = button(page, 'End review');
  const send = button(page, 'Refund with passkey');
  await end.waitFor({ timeout: 60_000 });

  // The read after the refund answers last. It has the review that the member ends meanwhile.
  let release = (): void => undefined;
  service.state.heldRead = new Promise<void>((resolve) => (release = resolve));
  await page.getByLabel('Amount, at most').fill('100');
  await page.getByLabel('Your name for this refund').fill('late-1');
  await send.click();
  await expect.poll(() => service.state.heldRead === null, { timeout: 30_000 }).toBe(true);
  await expect(button(page, 'Working...')).toBeDisabled();
  await end.click();
  await visible(page.getByText('Money that arrived beside the order'));
  await expect(end).toHaveCount(0);
  release();
  await expect(send).toBeEnabled();
  await visible(page.getByText('Refunded ¥100'));
  await expect(end).toHaveCount(0);
  expect(order.refunds).toMatchObject([{ reference: 'late-1', amount: 100 }]);
});

import React from 'react';
import { t } from '@core/i18n';
import { useDashboardSelectedContext } from '@core/dashboard/selectedContext';
import {
  ConsoleDecodeError,
  decodeConsoleEnum,
  decodeConsoleMinorAmount,
} from '@core/dashboard/consoleDecode';
import { consoleErrorMessage, parseConsoleJson } from '@core/dashboard/consoleHttp';
import { sendWithConsoleStepUp } from '../consoleStepUp';
import {
  fetchWalletConsole,
  isResponseObject,
  type WalletRequestScope,
} from '../consoleWalletHttp';

/* The Console's client of the checkout. The types are those of the operator routes of
   `@seams/checkout`, for the fields that the screens show. */

const CHECKOUT_PATH = '/console/checkout';
export const ORDERS_PAGE_SIZE = 50;

/** The project and environment of a checkout page. Each request of the page names them. */
type CheckoutScope = WalletRequestScope;

/** The scope of the page. Another tab can select another environment; this page keeps its own. */
export function useCheckoutScope(): CheckoutScope {
  const { project, environment } = useDashboardSelectedContext();
  return React.useMemo(
    () => ({ projectId: project, environmentId: environment }),
    [project, environment],
  );
}

/** An amount in the minor unit of its currency: yen for JPY, cents for USD. */
export type CheckoutMoney = { readonly amount: number; readonly currency: string };

const ORDER_STATES = [
  'open',
  'paid',
  'expired',
  'cancelled',
  'partially_refunded',
  'refunded',
] as const;
const ATTEMPT_STATES = [
  'created',
  'requires_action',
  'pending_offline',
  'awaiting_chain',
  'succeeded',
  'failed',
  'cancelled',
  'expired',
] as const;
const REFUND_STATES = ['pending', 'succeeded', 'failed'] as const;
const UNEXPECTED_PLACES = ['payment', 'balance'] as const;
const UNEXPECTED_REASONS = ['attempt_not_active', 'wrong_amount'] as const;

export type CheckoutOrderState = (typeof ORDER_STATES)[number];
export type CheckoutAttemptState = (typeof ATTEMPT_STATES)[number];

export type CheckoutAttempt = {
  readonly id: string;
  readonly method: string;
  readonly rail: string;
  readonly state: CheckoutAttemptState;
  readonly createdAtMs: number;
};

export type CheckoutRefund = {
  readonly id: string;
  readonly reference: string;
  readonly amount: number;
  readonly state: (typeof REFUND_STATES)[number];
  readonly createdAtMs: number;
};

export type CheckoutOrder = {
  readonly id: string;
  readonly reference: string;
  readonly state: CheckoutOrderState;
  readonly currency: string;
  readonly amount: number;
  readonly customerEmail: string | null;
  readonly refundedAmount: number;
  readonly refunds: readonly CheckoutRefund[];
  readonly needsReview: boolean;
  readonly disputed: boolean;
  readonly createdAtMs: number;
  readonly attempts: readonly CheckoutAttempt[];
};

/** Money that arrived and that the order did not wait for. */
export type CheckoutUnexpectedPayment = {
  readonly id: string;
  readonly rail: string;
  readonly amount: number;
  readonly currency: string;
  readonly reason: (typeof UNEXPECTED_REASONS)[number];
  /** Where money waits that is not a payment of its own. */
  readonly place: (typeof UNEXPECTED_PLACES)[number] | null;
  readonly createdAtMs: number;
};

export type CheckoutOrderDetail = {
  readonly order: CheckoutOrder;
  readonly unexpectedPayments: readonly CheckoutUnexpectedPayment[];
  readonly refundsToDecide: readonly string[];
  readonly reviewVersion: number;
};

export type CheckoutConfig = {
  readonly routing: Readonly<Record<string, string>>;
  readonly eventUrl: string | null;
  readonly voucherDays?: number;
  /** The login of returning customers. The screens keep it as it is. */
  readonly identity?: unknown;
};

export type CheckoutRail = {
  readonly rail: string;
  readonly methods: readonly string[];
  readonly webhookUrl: string;
};

export type CheckoutSettings = {
  /** Null until the first save makes the checkout of this environment. */
  readonly config: CheckoutConfig | null;
  readonly rails: readonly CheckoutRail[];
  readonly accounts: readonly {
    readonly rail: string;
    readonly publishableKey: string | null;
  }[];
};

/** A request that the Console or the checkout refused, or that got no answer. */
export class CheckoutRequestError extends Error {
  constructor(
    readonly code: string,
    /** True when nobody said no: the change can be made or not made. */
    readonly outcomeUnknown: boolean,
    message: string,
  ) {
    super(message);
    this.name = 'CheckoutRequestError';
  }
}

function decodeText(raw: unknown, field: string): string {
  if (typeof raw !== 'string' || !raw) throw new ConsoleDecodeError(field, raw);
  return raw;
}

function decodeRow(raw: unknown, field: string): Record<string, unknown> {
  if (!isResponseObject(raw)) throw new ConsoleDecodeError(field, raw);
  return raw;
}

function decodeRows<T>(raw: unknown, field: string, decode: (row: unknown) => T): readonly T[] {
  if (!Array.isArray(raw)) throw new ConsoleDecodeError(field, raw);
  return raw.map(decode);
}

function decodeAttempt(raw: unknown): CheckoutAttempt {
  const row = decodeRow(raw, 'payment');
  return {
    id: decodeText(row.id, 'payment ID'),
    method: decodeText(row.method, 'payment method'),
    rail: decodeText(row.rail, 'payment provider'),
    state: decodeConsoleEnum(row.state, ATTEMPT_STATES, 'payment state'),
    createdAtMs: decodeConsoleMinorAmount(row.createdAtMs, 'payment time'),
  };
}

function decodeRefund(raw: unknown): CheckoutRefund {
  const row = decodeRow(raw, 'refund');
  return {
    id: decodeText(row.id, 'refund ID'),
    reference: decodeText(row.reference, 'refund reference'),
    amount: decodeConsoleMinorAmount(row.amount, 'refund amount'),
    state: decodeConsoleEnum(row.state, REFUND_STATES, 'refund state'),
    createdAtMs: decodeConsoleMinorAmount(row.createdAtMs, 'refund time'),
  };
}

function decodeOrder(raw: unknown): CheckoutOrder {
  const row = decodeRow(raw, 'order');
  return {
    id: decodeText(row.id, 'order ID'),
    reference: decodeText(row.reference, 'order reference'),
    state: decodeConsoleEnum(row.state, ORDER_STATES, 'order state'),
    currency: decodeText(row.currency, 'currency'),
    amount: decodeConsoleMinorAmount(row.amount, 'order amount'),
    customerEmail: row.customerEmail === null ? null : decodeText(row.customerEmail, 'customer'),
    refundedAmount: decodeConsoleMinorAmount(row.refundedAmount, 'refunded amount'),
    refunds: decodeRows(row.refunds, 'refunds', decodeRefund),
    needsReview: row.needsReview === true,
    disputed: row.disputed === true,
    createdAtMs: decodeConsoleMinorAmount(row.createdAtMs, 'order time'),
    attempts: decodeRows(row.attempts, 'payments', decodeAttempt),
  };
}

function decodeUnexpectedPayment(raw: unknown): CheckoutUnexpectedPayment {
  const row = decodeRow(raw, 'unexpected payment');
  return {
    id: decodeText(row.payment_id, 'unexpected payment ID'),
    rail: decodeText(row.rail_id, 'unexpected payment provider'),
    amount: decodeConsoleMinorAmount(row.amount, 'unexpected amount'),
    currency: decodeText(row.currency, 'currency'),
    reason: decodeConsoleEnum(row.reason, UNEXPECTED_REASONS, 'reason'),
    place: row.place === null ? null : decodeConsoleEnum(row.place, UNEXPECTED_PLACES, 'place'),
    createdAtMs: decodeConsoleMinorAmount(row.created_at_ms, 'unexpected payment time'),
  };
}

function decodeSettings(raw: unknown): CheckoutSettings {
  const row = decodeRow(raw, 'checkout');
  return {
    config: row.config === null ? null : decodeConfig(row.config),
    rails: decodeRows(row.rails, 'providers', (entry) => {
      const rail = decodeRow(entry, 'provider');
      return {
        rail: decodeText(rail.rail, 'provider'),
        methods: decodeRows(rail.methods, 'methods', (method) => decodeText(method, 'method')),
        webhookUrl: decodeText(rail.webhookUrl, 'webhook URL'),
      };
    }),
    accounts: decodeRows(row.accounts, 'accounts', (entry) => {
      const account = decodeRow(entry, 'account');
      const key = isResponseObject(account.public) ? account.public.publishableKey : undefined;
      return {
        rail: decodeText(account.rail, 'account provider'),
        publishableKey: typeof key === 'string' ? key : null,
      };
    }),
  };
}

function decodeConfig(raw: unknown): CheckoutConfig {
  const { routing, eventUrl, voucherDays, identity } = decodeRow(raw, 'configuration');
  return {
    routing: Object.fromEntries(
      Object.entries(decodeRow(routing, 'routing')).map(([method, rail]) => [
        method,
        decodeText(rail, 'provider of a method'),
      ]),
    ),
    eventUrl: eventUrl === null ? null : decodeText(eventUrl, 'event URL'),
    ...(voucherDays === undefined
      ? {}
      : { voucherDays: decodeConsoleMinorAmount(voucherDays, 'voucher days') }),
    ...(identity === undefined ? {} : { identity }),
  };
}

/** The codes whose text is the Console's own. Each other refusal has the text of the checkout. */
function refusalText(code: string): string | null {
  switch (code) {
    case 'checkout_not_configured':
      return t('checkoutNotConfigured');
    case 'checkout_unavailable':
      return t('checkoutUnavailable');
    case 'review_outdated':
      return t('checkoutReviewOutdated');
    case 'reference_reused':
      return t('checkoutRefundReferenceUsed');
    default:
      return null;
  }
}

function readAnswer(response: Response, body: unknown): unknown {
  if (response.ok && isResponseObject(body) && body.ok === true) return body.checkout;
  const code = isResponseObject(body) && typeof body.code === 'string' ? body.code : '';
  throw new CheckoutRequestError(
    code,
    // A 501 is the Console's own answer, before the checkout got the request.
    response.ok || (response.status >= 500 && response.status !== 501),
    refusalText(code) ?? consoleErrorMessage(response, body, t('checkoutLoadFailed')),
  );
}

async function read(scope: CheckoutScope, path: string): Promise<unknown> {
  const response = await fetchWalletConsole({
    method: 'GET',
    path: `${CHECKOUT_PATH}${path}`,
    operation: 'Checkout request',
    scope,
  });
  return readAnswer(response, await parseConsoleJson(response));
}

/**
 * A change. The server asks for fresh step-up when the change needs it. `check` runs before each
 * send, so also after the passkey, and stops the change with an error.
 */
async function change(
  scope: CheckoutScope,
  method: 'POST' | 'PUT',
  path: string,
  body: unknown,
  check?: () => Promise<void>,
): Promise<unknown> {
  const answer = await sendWithConsoleStepUp(async () => {
    await check?.();
    try {
      return await fetchWalletConsole({
        method,
        path: `${CHECKOUT_PATH}${path}`,
        body,
        operation: 'Checkout change',
        scope,
      });
    } catch {
      throw new CheckoutRequestError('checkout_unavailable', true, t('checkoutUnavailable'));
    }
  });
  return readAnswer(answer.response, answer.body);
}

async function changeOrder(
  scope: CheckoutScope,
  path: string,
  body: unknown,
): Promise<CheckoutOrder> {
  return decodeOrder(await change(scope, 'POST', path, body));
}

export async function readCheckoutSettings(scope: CheckoutScope): Promise<CheckoutSettings> {
  return decodeSettings(await read(scope, ''));
}

export async function listCheckoutOrders(
  scope: CheckoutScope,
  filter: {
    readonly needsReview: boolean;
    /** The last order of the page before. */
    readonly before?: string;
  },
): Promise<readonly CheckoutOrder[]> {
  const query = new URLSearchParams();
  if (filter.needsReview) query.set('needsReview', '1');
  if (filter.before) query.set('before', filter.before);
  const search = query.size > 0 ? `?${query}` : '';
  const answer = decodeRow(await read(scope, `/orders${search}`), 'order list');
  return decodeRows(answer.orders, 'orders', decodeOrder);
}

function orderPath(orderId: string): string {
  return `/orders/${encodeURIComponent(orderId)}`;
}

export async function readCheckoutOrder(
  scope: CheckoutScope,
  orderId: string,
): Promise<CheckoutOrderDetail> {
  const answer = decodeRow(await read(scope, orderPath(orderId)), 'order');
  return {
    order: decodeOrder(answer.order),
    unexpectedPayments: decodeRows(
      answer.unexpectedPayments,
      'unexpected payments',
      decodeUnexpectedPayment,
    ),
    refundsToDecide: decodeRows(answer.refundsToDecide, 'refunds to decide', (reference) =>
      decodeText(reference, 'refund reference'),
    ),
    reviewVersion: decodeConsoleMinorAmount(answer.reviewVersion, 'review version'),
  };
}

/** A repeat with the same reference and amount is the same refund. */
export function refundCheckoutOrder(
  scope: CheckoutScope,
  orderId: string,
  refund: { readonly reference: string; readonly amount: number },
): Promise<CheckoutOrder> {
  return changeOrder(scope, `${orderPath(orderId)}/refunds`, refund);
}

export function decideCheckoutRefund(
  scope: CheckoutScope,
  orderId: string,
  result: { readonly reference: string; readonly state: 'succeeded' | 'failed' },
): Promise<CheckoutOrder> {
  return changeOrder(scope, `${orderPath(orderId)}/refund-result`, result);
}

/** Ends the review that the member read. A newer cause keeps the order in review. */
export function endCheckoutReview(
  scope: CheckoutScope,
  orderId: string,
  reviewVersion: number,
): Promise<CheckoutOrder> {
  return changeOrder(scope, `${orderPath(orderId)}/review`, { reviewVersion });
}

/**
 * Saves the settings that the member made from `base`, the settings that the page read. A save
 * replaces all settings, so it is not sent when the checkout has other settings than `base`: it
 * would undo the change of another member. Returns the saved settings, and the event secret when
 * this save made the checkout. The secret is not given again.
 */
export async function saveCheckoutConfig(
  scope: CheckoutScope,
  base: CheckoutConfig | null,
  config: CheckoutConfig,
): Promise<{ readonly config: CheckoutConfig; readonly eventSecret: string | null }> {
  async function unchanged(): Promise<void> {
    let current: CheckoutConfig | null;
    try {
      current = (await readCheckoutSettings(scope)).config;
    } catch (failure: unknown) {
      // The change was not sent, so it was not made.
      const code = failure instanceof CheckoutRequestError ? failure.code : '';
      const message = failure instanceof Error && failure.message ? failure.message : '';
      throw new CheckoutRequestError(code, false, message || t('checkoutLoadFailed'));
    }
    if (JSON.stringify(current) !== JSON.stringify(base)) {
      throw new CheckoutRequestError('settings_changed', false, t('checkoutSettingsChanged'));
    }
  }
  const answer = decodeRow(await change(scope, 'PUT', '', config, unchanged), 'checkout');
  const { eventSecret } = answer;
  return {
    config: decodeConfig(answer.config),
    eventSecret: eventSecret === null ? null : decodeText(eventSecret, 'event secret'),
  };
}

export async function connectCheckoutRail(
  scope: CheckoutScope,
  rail: string,
  keys: Readonly<Record<string, string>>,
): Promise<void> {
  await change(scope, 'PUT', `/rails/${encodeURIComponent(rail)}`, keys);
}

/** Returns a new event secret. The one before it stops at once. */
export async function replaceCheckoutEventSecret(scope: CheckoutScope): Promise<string> {
  const answer = decodeRow(await change(scope, 'POST', '/event-secret', {}), 'event secret');
  return decodeText(answer.eventSecret, 'event secret');
}

/** Returns the providers that now know the domain. */
export async function registerCheckoutWalletDomain(
  scope: CheckoutScope,
  domain: string,
): Promise<readonly string[]> {
  const answer = decodeRow(await change(scope, 'POST', '/wallet-domains', { domain }), 'domain');
  return decodeRows(answer.rails, 'providers', (rail) => decodeText(rail, 'provider'));
}

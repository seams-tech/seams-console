import { consoleLocale, t, type MessageKey } from '@core/i18n';
import type { DashboardTableTone } from '@core/dashboard/components/DashboardTable';
import type {
  CheckoutAttempt,
  CheckoutAttemptState,
  CheckoutMoney,
  CheckoutOrder,
  CheckoutRefund,
} from './consoleCheckoutApi';

export type CheckoutBadge = { readonly label: string; readonly tone: DashboardTableTone };

const METHOD_KEYS: Readonly<Record<string, MessageKey>> = {
  card: 'checkoutMethodCard',
  apple_pay: 'checkoutMethodApplePay',
  google_pay: 'checkoutMethodGooglePay',
  konbini: 'checkoutMethodKonbini',
  bank_transfer: 'checkoutMethodBankTransfer',
  pay_easy: 'checkoutMethodPayEasy',
  paypay: 'checkoutMethodPaypay',
  rakuten_pay: 'checkoutMethodRakutenPay',
  merpay: 'checkoutMethodMerpay',
  au_pay: 'checkoutMethodAuPay',
  d_barai: 'checkoutMethodDBarai',
  paidy: 'checkoutMethodPaidy',
};

export function methodLabel(method: string): string {
  const key = METHOD_KEYS[method];
  return key ? t(key) : method;
}

/** The methods in the order in which the checkout shows them, then the ones it does not know. */
export function sortMethods(methods: Iterable<string>): string[] {
  const order = Object.keys(METHOD_KEYS);
  const place = (method: string) => (METHOD_KEYS[method] ? order.indexOf(method) : order.length);
  return [...new Set(methods)].sort((left, right) => place(left) - place(right));
}

/** The reference of a refund that the provider made, before the provider's refund ID. */
export const PROVIDER_REFUND = 'provider:';

/** The provider's refund ID of a refund that the provider made, or null for another refund. */
export function providerRefundId({ reference }: { readonly reference: string }): string | null {
  return reference.startsWith(PROVIDER_REFUND) ? reference.slice(PROVIDER_REFUND.length) : null;
}

export function railLabel(rail: string): string {
  if (rail === 'stripe') return 'Stripe';
  return rail === 'komoju' ? 'KOMOJU' : rail;
}

export function attemptLabel(attempt: CheckoutAttempt): string {
  return t('checkoutMethodWithRail', {
    method: methodLabel(attempt.method),
    rail: railLabel(attempt.rail),
  });
}

function amountFormat(currency: string): Intl.NumberFormat {
  return new Intl.NumberFormat(consoleLocale, { style: 'currency', currency });
}

function fractionDigits(currency: string): number {
  return amountFormat(currency).resolvedOptions().maximumFractionDigits ?? 0;
}

export function formatMoney({ amount, currency }: CheckoutMoney): string {
  return amountFormat(currency).format(amount / 10 ** fractionDigits(currency));
}

/** The amount as a person types it: without the symbol and the group marks. */
export function plainMoney({ amount, currency }: CheckoutMoney): string {
  const digits = fractionDigits(currency);
  return (amount / 10 ** digits).toFixed(digits);
}

/** What a person typed, in minor units. Null for text that is not an amount of the currency. */
export function parseMoney(text: string, currency: string): number | null {
  const plain = text
    .normalize('NFKC')
    .trim()
    .replace(/^[¥$]\s*/, '')
    .replace(/,(?=\d{3}(?!\d))/g, '');
  const match = /^(\d{1,12})(?:\.(\d+))?$/.exec(plain);
  if (!match) return null;
  const digits = fractionDigits(currency);
  const fraction = match[2] ?? '';
  if (fraction.length > digits) return null;
  return Number(`${match[1]}${fraction.padEnd(digits, '0')}`);
}

const ACTIVE_STATES: readonly CheckoutAttemptState[] = [
  'created',
  'requires_action',
  'pending_offline',
  'awaiting_chain',
];

/** The payment that says the most about the order: the paid one, the active one, or the last. */
export function mainAttempt({ attempts }: CheckoutOrder): CheckoutAttempt | null {
  return (
    attempts.find((attempt) => attempt.state === 'succeeded') ??
    attempts.find((attempt) => ACTIVE_STATES.includes(attempt.state)) ??
    attempts.at(-1) ??
    null
  );
}

function moneyBadge(order: CheckoutOrder): CheckoutBadge {
  switch (order.state) {
    case 'paid':
      return { label: t('checkoutStatePaid'), tone: 'success' };
    case 'partially_refunded': {
      const amount = formatMoney({ amount: order.refundedAmount, currency: order.currency });
      return { label: t('checkoutStatePartlyRefunded', { amount }), tone: 'neutral' };
    }
    case 'refunded':
      return { label: t('checkoutStateRefunded'), tone: 'neutral' };
    case 'expired':
      return { label: t('checkoutStateExpired'), tone: 'neutral' };
    case 'cancelled':
      return { label: t('checkoutStateCancelled'), tone: 'neutral' };
    case 'open': {
      const waits = order.attempts.some((attempt) => ACTIVE_STATES.includes(attempt.state));
      return { label: t(waits ? 'checkoutStateWaits' : 'checkoutStateOpen'), tone: 'neutral' };
    }
  }
}

/** What the merchant has to look at comes first, then what happened to the money. */
export function orderBadges(order: CheckoutOrder): readonly CheckoutBadge[] {
  return [
    ...(order.needsReview
      ? [{ label: t('checkoutStateNeedsReview'), tone: 'warning' } as const]
      : []),
    ...(order.disputed ? [{ label: t('checkoutStateDisputed'), tone: 'danger' } as const] : []),
    moneyBadge(order),
  ];
}

export function attemptBadge(state: CheckoutAttemptState): CheckoutBadge {
  switch (state) {
    case 'created':
      return { label: t('checkoutAttemptStarted'), tone: 'neutral' };
    case 'requires_action':
      return { label: t('checkoutAttemptAction'), tone: 'neutral' };
    case 'pending_offline':
    case 'awaiting_chain':
      return { label: t('checkoutStateWaits'), tone: 'neutral' };
    case 'succeeded':
      return { label: t('checkoutStatePaid'), tone: 'success' };
    case 'failed':
      return { label: t('checkoutAttemptFailed'), tone: 'danger' };
    case 'cancelled':
      return { label: t('checkoutStateCancelled'), tone: 'neutral' };
    case 'expired':
      return { label: t('checkoutStateExpired'), tone: 'neutral' };
  }
}

/** `toDecide`: the provider gave no result in time, and only the merchant can say what it is. */
export function refundBadge({ state }: CheckoutRefund, toDecide: boolean): CheckoutBadge {
  switch (state) {
    case 'pending':
      return {
        label: t(toDecide ? 'checkoutRefundNoResult' : 'checkoutRefundPending'),
        tone: 'warning',
      };
    case 'succeeded':
      return { label: t('checkoutRefundSucceeded'), tone: 'success' };
    case 'failed':
      return { label: t('checkoutRefundFailed'), tone: 'danger' };
  }
}

/** What can still be refunded. A pending refund keeps its amount. */
export function refundableAmount(order: CheckoutOrder): number {
  if (order.state !== 'paid' && order.state !== 'partially_refunded') return 0;
  return order.refunds
    .filter((refund) => refund.state !== 'failed')
    .reduce((left, refund) => left - refund.amount, order.amount);
}

/** A public key, short enough to recognize it: `pk_live_…8sK2`. */
export function shortKey(key: string): string {
  const prefix = /^[a-z]+_(?:test|live)_/.exec(key)?.[0] ?? '';
  return key.length > prefix.length + 8 ? `${prefix}…${key.slice(-4)}` : key;
}

/** The text of a failed request or passkey for the person. */
export function errorText(error: unknown, fallback: string): string {
  if (error instanceof DOMException && ['AbortError', 'NotAllowedError'].includes(error.name)) {
    return t('commonStepUpCancelled');
  }
  return error instanceof Error && error.message ? error.message : fallback;
}

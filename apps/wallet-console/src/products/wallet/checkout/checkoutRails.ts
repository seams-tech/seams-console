import { t } from '@core/i18n';
import { railLabel } from './checkoutPresentation';

/** One key of a provider account, as the operator route names it. */
export type RailKeyField = {
  readonly name: string;
  readonly label: string;
  readonly hint?: string;
  readonly secret: boolean;
};

const PUBLISHABLE = 'publishableKey';

function startsWith(...prefixes: readonly string[]): string {
  return t('checkoutConnectStartsWith', { prefix: prefixes.join(' / ') });
}

/** The keys that the account of a provider needs. */
export function railKeyFields(rail: string): readonly RailKeyField[] {
  const publishable = (hint: string): RailKeyField => ({
    name: PUBLISHABLE,
    label: t('checkoutConnectPublishable'),
    hint,
    secret: false,
  });
  switch (rail) {
    case 'stripe':
      return [
        publishable(startsWith('pk_live_', 'pk_test_')),
        {
          name: 'restrictedKey',
          label: t('checkoutConnectRestricted'),
          hint: startsWith('rk_live_', 'rk_test_'),
          secret: true,
        },
        {
          name: 'webhookSecret',
          label: t('checkoutConnectWebhookSecret'),
          hint: startsWith('whsec_'),
          secret: true,
        },
      ];
    case 'komoju':
      return [
        publishable(startsWith('pk_live_', 'pk_test_')),
        {
          name: 'secretKey',
          label: t('checkoutConnectSecret'),
          hint: startsWith('sk_live_', 'sk_test_'),
          secret: true,
        },
        { name: 'webhookSecret', label: t('checkoutConnectWebhookSecret'), secret: true },
      ];
    default:
      throw new Error(`The Console does not know the keys of ${railLabel(rail)}`);
  }
}

/** True for a provider whose account this Console can connect. */
export function isKnownRail(rail: string): boolean {
  return rail === 'stripe' || rail === 'komoju';
}

/** The events that the merchant selects for the webhook at the provider. */
export function railWebhookEvents(rail: string): string {
  return rail === 'stripe'
    ? 'payment_intent.*, refund.*, charge.dispute.created, cash_balance.funds_available'
    : 'payment.*, chargeback_request.*';
}

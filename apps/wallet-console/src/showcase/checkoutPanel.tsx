import { t } from '@/marketing/i18n/browser';
import React from 'react';
import {
  expressCents,
  formatBalance,
  formatPrice,
  formatTokenAmount,
  shop,
  subtotalCents,
  totalCents,
  type CheckoutChoice,
  type Delivery,
} from './checkoutCart';
import { paymentTokens, type SampleToken } from './sampleTokens';

/* The parts of the shop's order that the card checkout and the full page share:
   the address, the delivery and wallet choices, the totals and the Pay button. */

function TokenBadge({ token }: { token: SampleToken }): React.JSX.Element {
  return (
    <span className="checkout-token" data-token={token.symbol} aria-hidden="true">
      {token.symbol === 'JPYC' ? '¥' : '$'}
    </span>
  );
}

export function ShipTo(): React.JSX.Element {
  return (
    <dl className="checkout-ship">
      <dt>{t('shipTo')}</dt>
      <dd>
        {t('sampleCustomer')}
        <small>{t('sampleAddress')}</small>
      </dd>
    </dl>
  );
}

export function CheckoutPayment({
  choice,
  onDelivery,
  onToken,
  onPay,
}: {
  choice: CheckoutChoice;
  onDelivery: (delivery: Delivery) => void;
  onToken: (token: SampleToken) => void;
  onPay: () => void;
}): React.JSX.Element {
  const total = formatTokenAmount(choice.token, totalCents(choice));
  return (
    <>
      <fieldset className="checkout-choices">
        <legend>{t('delivery')}</legend>
        <label>
          <input
            type="radio"
            name="checkout-delivery"
            checked={choice.delivery === 'standard'}
            onChange={() => onDelivery('standard')}
          />
          <span>
            {t('standardDelivery')}
            <small>{t('standardDays')}</small>
          </span>
          <strong>{t('free')}</strong>
        </label>
        <label>
          <input
            type="radio"
            name="checkout-delivery"
            checked={choice.delivery === 'express'}
            onChange={() => onDelivery('express')}
          />
          <span>
            {t('expressDelivery')}
            <small>{t('expressDays')}</small>
          </span>
          <strong>{formatPrice(expressCents)}</strong>
        </label>
      </fieldset>
      <fieldset className="checkout-choices">
        <legend>{t('payFromWallet')}</legend>
        {paymentTokens.map((option) => (
          <label key={option.id}>
            <input
              type="radio"
              name="checkout-token"
              checked={choice.token.id === option.id}
              onChange={() => onToken(option)}
            />
            <TokenBadge token={option} />
            <span>
              {option.symbol}{' '}
              <span className="checkout-network">
                {t('onNetwork').replaceAll('{network}', option.network)}
              </span>
              <small>{t('balance').replaceAll('{amount}', formatBalance(option))}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <dl className="checkout-totals">
        <dt>{t('subtotal')}</dt>
        <dd>{formatPrice(subtotalCents(choice.quantities))}</dd>
        <dt>{t('shipping')}</dt>
        <dd>{choice.delivery === 'express' ? formatPrice(expressCents) : t('free')}</dd>
        <dt>{t('networkFee')}</dt>
        <dd>{t('paidByShop').replaceAll('{shop}', shop.name)}</dd>
        <dt className="checkout-total">{t('total')}</dt>
        <dd className="checkout-total">{total}</dd>
      </dl>
      <button className="checkout-confirm" type="button" onClick={onPay}>
        <span>{t('payTotal').replaceAll('{amount}', total)}</span>
        <span aria-hidden="true">→</span>
      </button>
    </>
  );
}

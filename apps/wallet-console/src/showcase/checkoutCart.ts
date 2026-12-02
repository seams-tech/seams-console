import { locale, t } from '@/marketing/i18n/browser';
import { paymentTokens, type SampleToken } from './sampleTokens';
import plainThumb from './products/baumkuchen-plain-thumb.webp';
import matchaThumb from './products/baumkuchen-matcha-thumb.webp';

/* The sample shop's products: a plain and a matcha baumkuchen. Prices are in
   US cents; the Japanese page shows yen at a fixed sample rate. Each page pays
   in its own stablecoin, so the amount to pay is the price in the shop's
   currency. The card checkout sells one of each; the full page lets the
   shopper choose how many. */

export type Delivery = 'standard' | 'express';

export const cart: readonly {
  readonly id: string;
  readonly flavor: string;
  readonly description: string;
  readonly thumb: string;
  readonly cents: number;
}[] = [
  {
    id: 'plain',
    flavor: t('flavorPlain'),
    description: t('descriptionPlain'),
    thumb: plainThumb,
    cents: 1200,
  },
  {
    id: 'matcha',
    flavor: t('flavorMatcha'),
    description: t('descriptionMatcha'),
    thumb: matchaThumb,
    cents: 1400,
  },
];

/** How many of each product, in the order of `cart`. */
export type Quantities = readonly number[];

export const oneOfEach: Quantities = cart.map(() => 1);

export const maxQuantity = 9;

export function itemCount(quantities: Quantities): number {
  return quantities.reduce((sum, quantity) => sum + quantity, 0);
}

export const shop = {
  name: t('shopName'),
  order: '2048',
  wallet: `0x5A1E${'0'.repeat(32)}0542`,
} as const;

const yenPerDollar = 150;
const shopCurrency = locale === 'ja' ? 'JPY' : 'USD';

export const expressCents = 600;

// Sample wallet balances, shown with each way to pay.
const balances: Readonly<Record<SampleToken['id'], number>> = {
  'usdc-base': 250,
  'usdc-ethereum': 120,
  'jpyc-ethereum': 25_000,
};

export function subtotalCents(quantities: Quantities): number {
  return cart.reduce((sum, item, index) => sum + item.cents * (quantities[index] ?? 0), 0);
}

export function totalCents(choice: CheckoutChoice): number {
  return subtotalCents(choice.quantities) + (choice.delivery === 'express' ? expressCents : 0);
}

function inShopCurrency(cents: number): number {
  return shopCurrency === 'JPY' ? (cents / 100) * yenPerDollar : cents / 100;
}

const numbers = new Intl.NumberFormat(locale === 'ja' ? 'ja-JP' : 'en-US', {
  minimumFractionDigits: shopCurrency === 'JPY' ? 0 : 2,
  maximumFractionDigits: shopCurrency === 'JPY' ? 0 : 2,
});

/** A price as the shop shows it: dollars in English, yen in Japanese. */
export function formatPrice(cents: number): string {
  return new Intl.NumberFormat(locale === 'ja' ? 'ja-JP' : 'en-US', {
    style: 'currency',
    currency: shopCurrency,
  }).format(inShopCurrency(cents));
}

/** The amount the wallet transfers: whole units and at most two decimals, no grouping. */
export function tokenAmount(cents: number): string {
  const value = inShopCurrency(cents);
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

/** The same amount for the shop's own panel, grouped and with its symbol. */
export function formatTokenAmount(token: SampleToken, cents: number): string {
  return `${numbers.format(inShopCurrency(cents))} ${token.symbol}`;
}

export function formatBalance(token: SampleToken): string {
  return numbers.format(balances[token.id]);
}

export type CheckoutChoice = {
  readonly quantities: Quantities;
  readonly token: SampleToken;
  readonly delivery: Delivery;
};

export function choiceQuery(choice: CheckoutChoice): string {
  return `items=${choice.quantities.join(',')}&pay=${choice.token.id}&delivery=${choice.delivery}`;
}

function quantitiesFrom(value: string | null): Quantities {
  const parts = value?.split(',') ?? [];
  if (parts.length !== cart.length) return oneOfEach;
  const quantities = parts.map(Number);
  const valid = quantities.every(
    (quantity) => Number.isInteger(quantity) && quantity >= 0 && quantity <= maxQuantity,
  );
  return valid && itemCount(quantities) > 0 ? quantities : oneOfEach;
}

export function choiceFrom(params: URLSearchParams): CheckoutChoice {
  const pay = params.get('pay');
  return {
    quantities: quantitiesFrom(params.get('items')),
    token: paymentTokens.find((token) => token.id === pay) ?? paymentTokens[0],
    delivery: params.get('delivery') === 'express' ? 'express' : 'standard',
  };
}

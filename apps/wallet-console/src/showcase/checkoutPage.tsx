import { t } from '@/marketing/i18n/browser';
import './embeddedFocus';
import '@seams/mpc-wallet/styles.css';
import './showcase.css';
import './checkout.css';
import './checkoutPage.css';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { CheckoutSession } from './checkoutSession';
import {
  cart,
  formatPrice,
  itemCount,
  maxQuantity,
  oneOfEach,
  shop,
  type CheckoutChoice,
  type Delivery,
  type Quantities,
} from './checkoutCart';
import { CheckoutPayment, ShipTo } from './checkoutPanel';
import { paymentTokens, type SampleToken } from './sampleTokens';
import { configureModalBackdrop } from './modalBackdrop';
import { applyCheckoutPalette } from './checkoutAppearance';

configureModalBackdrop();
applyCheckoutPalette(document.documentElement);

/* The sample shop's checkout as a full page: the products with their
   quantities, and the order beside them. Pay opens the SDK's dialog with the
   wallet approval; Back in the wallet closes it, and the order stays as it was. */

function itemName(item: (typeof cart)[number]): string {
  return `${item.flavor} ${t('productBaumkuchen')}`;
}

function CheckoutPage(): React.JSX.Element {
  const [quantities, setQuantities] = React.useState<Quantities>(oneOfEach);
  const [delivery, setDelivery] = React.useState<Delivery>('standard');
  const [token, setToken] = React.useState<SampleToken>(paymentTokens[0]);
  const session = usePageSession();
  const choice: CheckoutChoice = { quantities, token, delivery };
  const change = (index: number, step: number): void =>
    setQuantities((current) =>
      current.map((quantity, at) =>
        at === index ? Math.min(maxQuantity, Math.max(0, quantity + step)) : quantity,
      ),
    );
  return (
    <div className="checkout-page">
      <div>
        <header className="checkout-page-header">
          <span className="checkout-eyebrow">
            {t('orderNumber').replaceAll('{order}', shop.order)}
          </span>
          <h1>{shop.name}</h1>
          <p>{t('shopTagline')}</p>
        </header>
        <ul className="checkout-products">
          {cart.map((item, index) => (
            <li key={item.id} className="checkout-product">
              <img src={item.thumb} alt="" width={88} height={88} />
              <div>
                <h2>
                  {t('productBaumkuchen')}
                  <small>{item.flavor}</small>
                </h2>
                <p>{item.description}</p>
                <div className="checkout-product-buy">
                  <span>{formatPrice(item.cents)}</span>
                  <Stepper
                    name={itemName(item)}
                    quantity={quantities[index] ?? 0}
                    onStep={(step) => change(index, step)}
                  />
                </div>
              </div>
            </li>
          ))}
        </ul>
        <div className="checkout-page-ship">
          <ShipTo />
        </div>
      </div>
      <aside className="checkout-order" aria-labelledby="checkout-order-title">
        <h2 id="checkout-order-title">{t('yourOrder')}</h2>
        {itemCount(quantities) > 0 ? (
          <>
            <ul className="checkout-lines" aria-label={t('yourCart')}>
              {cart.map((item, index) =>
                quantities[index] ? (
                  <li key={item.id}>
                    <span>
                      {itemName(item)} <small>×{quantities[index]}</small>
                    </span>
                    <span>{formatPrice(item.cents * (quantities[index] ?? 0))}</span>
                  </li>
                ) : null,
              )}
            </ul>
            <CheckoutPayment
              choice={choice}
              onDelivery={setDelivery}
              onToken={setToken}
              onPay={() => session?.continueToWallet(choice)}
            />
          </>
        ) : (
          <p className="checkout-outcome">{t('emptyCart')}</p>
        )}
      </aside>
    </div>
  );
}

/** One session per payment: a paid or dismissed approval ends it, and the next Pay starts another. */
function usePageSession(): CheckoutSession | null {
  const [run, setRun] = React.useState(0);
  const [session, setSession] = React.useState<CheckoutSession | null>(null);
  React.useEffect(() => {
    const next = new CheckoutSession(() => setRun((value) => value + 1), 'page');
    setSession(next);
    return next.dispose;
  }, [run]);
  return session;
}

function Stepper({
  name,
  quantity,
  onStep,
}: {
  name: string;
  quantity: number;
  onStep: (step: number) => void;
}): React.JSX.Element {
  return (
    <div
      className="checkout-stepper"
      role="group"
      aria-label={t('quantityOf').replaceAll('{item}', name)}
    >
      <button
        type="button"
        aria-label={t('removeOne').replaceAll('{item}', name)}
        onClick={() => onStep(-1)}
      >
        −
      </button>
      <output aria-live="polite">{quantity}</output>
      <button
        type="button"
        aria-label={t('addOne').replaceAll('{item}', name)}
        onClick={() => onStep(1)}
      >
        +
      </button>
    </div>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(<CheckoutPage />);

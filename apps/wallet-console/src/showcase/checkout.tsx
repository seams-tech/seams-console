import { t } from '@/marketing/i18n/browser';
import './embeddedFocus';
import '@seams/mpc-wallet/styles.css';
import './showcase.css';
import './checkout.css';
import React from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { TransactionReviewControls } from '@seams/mpc-wallet/react';
import { CheckoutSession } from './checkoutSession';
import {
  cart,
  formatPrice,
  oneOfEach,
  shop,
  type CheckoutChoice,
  type Delivery,
} from './checkoutCart';
import { CheckoutPayment, ShipTo } from './checkoutPanel';
import { paymentTokens, type SampleToken } from './sampleTokens';
import { schedulePlayback } from './playbackClock';
import { configureModalBackdrop } from './modalBackdrop';
import { applyCheckoutPalette } from './checkoutAppearance';

configureModalBackdrop();
applyCheckoutPalette(document.documentElement);

/* A sample shop's own checkout card, shown in the SDK's modal. Pay hands the
   same modal to the wallet approval, which morphs from the card; Back in the
   wallet morphs it back. When a run ends, the checkout opens again. */

const reopenDelayMs = 700;

function Checkout(): React.JSX.Element {
  const [run, setRun] = React.useState(0);
  const [open, setOpen] = React.useState(true);
  const finish = React.useCallback(() => setOpen(false), []);
  React.useEffect(() => {
    if (open) return;
    return schedulePlayback(() => {
      setRun((value) => value + 1);
      setOpen(true);
    }, reopenDelayMs);
  }, [open]);
  return open ? <CheckoutReview key={run} onFinish={finish} /> : <></>;
}

function CheckoutReview({ onFinish }: { onFinish: () => void }): React.JSX.Element | null {
  const [session, setSession] = React.useState<CheckoutSession | null>(null);
  const [delivery, setDelivery] = React.useState<Delivery>('standard');
  const [token, setToken] = React.useState<SampleToken>(paymentTokens[0]);
  React.useEffect(() => {
    const next = new CheckoutSession(onFinish);
    setSession(next);
    return next.dispose;
  }, [onFinish]);
  if (!session) return null;
  const choice: CheckoutChoice = { quantities: oneOfEach, token, delivery };
  return createPortal(
    <section
      className="seams-transaction-review-content checkout-review"
      aria-labelledby="checkout-title"
      ref={session.observe}
    >
      <div className="checkout-heading">
        <h2 id="checkout-title">{t('checkoutTitle')}</h2>
        <span className="checkout-eyebrow">
          {shop.name} · {t('orderNumber').replaceAll('{order}', shop.order)}
        </span>
      </div>
      <CheckoutPanel
        choice={choice}
        onDelivery={setDelivery}
        onToken={setToken}
        controls={{
          continueToWallet: () => session.continueToWallet(choice),
          cancel: session.cancel,
          fail: session.fail,
        }}
      />
    </section>,
    session.slot,
  );
}

function CheckoutPanel({
  choice,
  onDelivery,
  onToken,
  controls,
}: {
  choice: CheckoutChoice;
  onDelivery: (delivery: Delivery) => void;
  onToken: (token: SampleToken) => void;
  controls: TransactionReviewControls;
}): React.JSX.Element {
  return (
    <>
      <ul className="checkout-items" aria-label={t('yourCart')}>
        {cart.map((item, index) => (
          <li key={item.id}>
            <img src={item.thumb} alt="" width={44} height={44} />
            <span>
              {t('productBaumkuchen')}
              <small>
                {item.flavor} · ×{choice.quantities[index]}
              </small>
            </span>
            <span>{formatPrice(item.cents)}</span>
          </li>
        ))}
      </ul>
      <ShipTo />
      <CheckoutPayment
        choice={choice}
        onDelivery={onDelivery}
        onToken={onToken}
        onPay={controls.continueToWallet}
      />
    </>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(<Checkout />);

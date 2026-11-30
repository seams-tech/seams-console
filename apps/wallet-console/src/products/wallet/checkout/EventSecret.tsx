import React from 'react';
import { Lock } from 'lucide-react';
import { t } from '@core/i18n';
import { CopyButton } from '@core/components/CopyButton';
import {
  DashboardInlineModal,
  DashboardModalCloseButton,
} from '@core/dashboard/components/DashboardInlineModal';
import { errorText } from './checkoutPresentation';
import { CheckoutRequestError, replaceCheckoutEventSecret } from './consoleCheckoutApi';
import { useWalletRequestScope } from '../consoleWalletHttp';

// Only the button closes the dialog of a secret: no route gives the secret a second time.
function keepOpen(): void {}

/** Shows a new event secret once. */
export function EventSecretModal(props: {
  readonly secret: string;
  readonly onSaved: () => void;
}): React.JSX.Element {
  const { secret, onSaved } = props;
  const titleId = React.useId();
  // A reload or a closed tab loses the secret, so the browser asks first.
  React.useEffect(() => {
    const ask = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      // Older browsers ask only when the event has a return value.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, []);
  return (
    <DashboardInlineModal
      isOpen
      ariaLabel={t('checkoutSecretTitle')}
      ariaLabelledBy={titleId}
      onRequestClose={keepOpen}
    >
      <div className="dashboard-modal__header">
        <h2 id={titleId}>{t('checkoutSecretTitle')}</h2>
      </div>
      <div>
        <p className="dashboard-modal__lede">{t('checkoutSecretShown')}</p>
        <div className="dashboard-webhook-secret">
          <div className="dashboard-webhook-secret__value">
            <code>{secret}</code>
            <CopyButton
              className="dashboard-context-copy"
              text={secret}
              ariaLabel={t('checkoutSecretCopy')}
            />
          </div>
        </div>
      </div>
      <div className="dashboard-form-actions">
        <button
          type="button"
          className="dashboard-pagination-button dashboard-pagination-button--primary"
          onClick={onSaved}
        >
          {t('checkoutSecretSaved')}
        </button>
      </div>
    </DashboardInlineModal>
  );
}

function ReplaceModal(props: {
  readonly onClose: () => void;
  readonly onMade: (secret: string) => void;
}): React.JSX.Element {
  const { onClose, onMade } = props;
  const titleId = React.useId();
  const scope = useWalletRequestScope();
  const [error, setError] = React.useState('');
  const [sending, setSending] = React.useState(false);
  const close = (): void => {
    if (!sending) onClose();
  };

  async function replace(): Promise<void> {
    setSending(true);
    setError('');
    try {
      onMade(await replaceCheckoutEventSecret(scope));
    } catch (failure: unknown) {
      const unknown = failure instanceof CheckoutRequestError && failure.outcomeUnknown;
      setError(unknown ? t('checkoutSecretUnknown') : errorText(failure, t('checkoutLoadFailed')));
      setSending(false);
    }
  }

  return (
    <DashboardInlineModal
      isOpen
      ariaLabel={t('checkoutSecretReplace')}
      ariaLabelledBy={titleId}
      onRequestClose={close}
    >
      <div className="dashboard-modal__header">
        <h2 id={titleId}>{t('checkoutSecretReplace')}</h2>
        <DashboardModalCloseButton
          ariaLabel={t('checkoutClose')}
          onClick={close}
          disabled={sending}
        />
      </div>
      <p className="dashboard-modal__lede">{t('checkoutSecretReplaceLead')}</p>
      {error ? (
        <p className="dashboard-form-alert" role="alert">
          {error}
        </p>
      ) : null}
      <div className="dashboard-form-actions">
        <button
          type="button"
          className="dashboard-pagination-button dashboard-pagination-button--secondary"
          disabled={sending}
          onClick={close}
        >
          {t('checkoutCancel')}
        </button>
        <button
          type="button"
          className="dashboard-pagination-button dashboard-pagination-button--primary dashboard-pagination-button--with-icon"
          disabled={sending}
          onClick={() => void replace()}
        >
          <Lock size={15} aria-hidden="true" />
          {sending ? t('checkoutWorking') : t('checkoutSecretReplaceSubmit')}
        </button>
      </div>
    </DashboardInlineModal>
  );
}

export function EventSecretSection(props: {
  readonly onMade: (secret: string) => void;
}): React.JSX.Element {
  const { onMade } = props;
  const [replacing, setReplacing] = React.useState(false);
  return (
    <section className="checkout-card" aria-labelledby="checkout-secret">
      <h2 id="checkout-secret">{t('checkoutSecretTitle')}</h2>
      <p className="dashboard-form-hint">{t('checkoutSecretLead')}</p>
      <div className="dashboard-form-actions">
        <button
          type="button"
          className="dashboard-pagination-button"
          onClick={() => setReplacing(true)}
        >
          {t('checkoutSecretReplace')}
        </button>
      </div>
      {replacing ? (
        <ReplaceModal
          onClose={() => setReplacing(false)}
          onMade={(secret) => {
            setReplacing(false);
            onMade(secret);
          }}
        />
      ) : null}
    </section>
  );
}

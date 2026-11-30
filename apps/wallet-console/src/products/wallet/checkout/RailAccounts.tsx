import React from 'react';
import { Lock } from 'lucide-react';
import { toast } from 'sonner';
import { t } from '@core/i18n';
import { CopyButton } from '@core/components/CopyButton';
import {
  DashboardInlineModal,
  DashboardModalCloseButton,
} from '@core/dashboard/components/DashboardInlineModal';
import { CheckoutBadges } from './CheckoutBadges';
import { CheckoutField } from './CheckoutField';
import { errorText, railLabel, shortKey } from './checkoutPresentation';
import { isKnownRail, railKeyFields, railWebhookEvents } from './checkoutRails';
import {
  connectCheckoutRail,
  type CheckoutRail,
  type CheckoutSettings,
} from './consoleCheckoutApi';
import { useWalletRequestScope } from '../consoleWalletHttp';

function WebhookUrl(props: { readonly rail: CheckoutRail }): React.JSX.Element {
  const { rail } = props;
  return (
    <div className="dashboard-webhook-secret">
      <span className="dashboard-webhook-secret__label">{t('checkoutAccountWebhook')}</span>
      <div className="dashboard-webhook-secret__value">
        <code>{rail.webhookUrl}</code>
        <CopyButton
          className="dashboard-context-copy"
          text={rail.webhookUrl}
          ariaLabel={t('checkoutAccountCopyWebhook', { rail: railLabel(rail.rail) })}
        />
      </div>
    </div>
  );
}

/** The keys live only in this dialog: a closed dialog has none, and no answer gives them back. */
function ConnectModal(props: {
  readonly rail: CheckoutRail;
  readonly onClose: () => void;
  readonly onConnected: () => Promise<void>;
}): React.JSX.Element {
  const { rail, onClose, onConnected } = props;
  const titleId = React.useId();
  const label = railLabel(rail.rail);
  const fields = railKeyFields(rail.rail);
  const scope = useWalletRequestScope();
  const [keys, setKeys] = React.useState<Readonly<Record<string, string>>>({});
  const [error, setError] = React.useState('');
  const [sending, setSending] = React.useState(false);
  const close = (): void => {
    if (!sending) onClose();
  };

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const values = fields.map(({ name }) => [name, (keys[name] ?? '').trim()] as const);
    if (values.some(([, value]) => !value)) return setError(t('checkoutConnectMissing'));
    setSending(true);
    setError('');
    try {
      await connectCheckoutRail(scope, rail.rail, Object.fromEntries(values));
      toast.success(t('checkoutConnectDone', { rail: label }));
      await onConnected();
      onClose();
    } catch (failure: unknown) {
      setError(errorText(failure, t('checkoutLoadFailed')));
      setSending(false);
    }
  }

  return (
    <DashboardInlineModal
      isOpen
      ariaLabel={t('checkoutAccountConnect', { rail: label })}
      ariaLabelledBy={titleId}
      onRequestClose={close}
    >
      <div className="dashboard-modal__header">
        <h2 id={titleId}>{t('checkoutAccountConnect', { rail: label })}</h2>
        <DashboardModalCloseButton
          ariaLabel={t('checkoutClose')}
          onClick={close}
          disabled={sending}
        />
      </div>
      <div>
        <p className="dashboard-modal__lede">{t('checkoutConnectLead', { rail: label })}</p>
        <WebhookUrl rail={rail} />
        <p className="dashboard-form-hint">
          {t('checkoutConnectEvents', { events: railWebhookEvents(rail.rail) })}
        </p>
      </div>
      <form
        className="checkout-form"
        autoComplete="off"
        noValidate
        onSubmit={(event) => void submit(event)}
      >
        {fields.map((field) => (
          <CheckoutField
            key={field.name}
            label={field.label}
            hint={field.hint}
            secret={field.secret}
            value={keys[field.name] ?? ''}
            disabled={sending}
            onChange={(value) => {
              setError('');
              setKeys((current) => ({ ...current, [field.name]: value }));
            }}
          />
        ))}
        {rail.rail === 'komoju' ? (
          <p className="dashboard-form-hint">{t('checkoutAccountKomojuNote')}</p>
        ) : null}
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
            type="submit"
            className="dashboard-pagination-button dashboard-pagination-button--primary dashboard-pagination-button--with-icon"
            disabled={sending}
          >
            <Lock size={15} aria-hidden="true" />
            {sending ? t('checkoutWorking') : t('checkoutConnectSubmit')}
          </button>
        </div>
      </form>
    </DashboardInlineModal>
  );
}

export function RailAccounts(props: {
  readonly settings: CheckoutSettings;
  readonly canManage: boolean;
  readonly onConnected: () => Promise<void>;
}): React.JSX.Element {
  const { settings, canManage, onConnected } = props;
  const [connecting, setConnecting] = React.useState<CheckoutRail | null>(null);
  return (
    <section className="checkout-card" aria-labelledby="checkout-accounts">
      <h2 id="checkout-accounts">{t('checkoutAccountsTitle')}</h2>
      {settings.config === null && canManage ? (
        <p className="dashboard-form-hint">{t('checkoutAccountSaveFirst')}</p>
      ) : null}
      <div className="checkout-columns">
        {settings.rails.map((rail) => {
          const account = settings.accounts.find((entry) => entry.rail === rail.rail);
          const label = railLabel(rail.rail);
          return (
            <article key={rail.rail} className="checkout-account" aria-label={label}>
              <div className="checkout-list-line">
                <h3>{label}</h3>
                <CheckoutBadges
                  badges={[
                    account
                      ? { label: t('checkoutAccountConnected'), tone: 'success' }
                      : { label: t('checkoutAccountMissing'), tone: 'neutral' },
                  ]}
                />
              </div>
              {account?.publishableKey ? (
                <code className="checkout-key">{shortKey(account.publishableKey)}</code>
              ) : null}
              {account ? <WebhookUrl rail={rail} /> : null}
              {rail.rail === 'komoju' && !account ? (
                <p className="dashboard-form-hint">{t('checkoutAccountKomojuNote')}</p>
              ) : null}
              {canManage && isKnownRail(rail.rail) ? (
                <button
                  type="button"
                  className="dashboard-pagination-button"
                  disabled={settings.config === null}
                  aria-label={
                    account ? t('checkoutAccountReplaceLabel', { rail: label }) : undefined
                  }
                  onClick={() => setConnecting(rail)}
                >
                  {account
                    ? t('checkoutAccountReplace')
                    : t('checkoutAccountConnect', { rail: label })}
                </button>
              ) : null}
            </article>
          );
        })}
      </div>
      {connecting ? (
        <ConnectModal
          rail={connecting}
          onClose={() => setConnecting(null)}
          onConnected={onConnected}
        />
      ) : null}
    </section>
  );
}

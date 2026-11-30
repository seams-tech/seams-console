import React from 'react';
import { Lock } from 'lucide-react';
import { t } from '@core/i18n';
import { CheckoutField } from './CheckoutField';
import { errorText, railLabel } from './checkoutPresentation';
import { useWalletRequestScope } from '../consoleWalletHttp';
import { registerCheckoutWalletDomain } from './consoleCheckoutApi';

const DOMAIN = /^[a-z0-9.-]+\.[a-z]{2,}$/;

type DomainResult = { readonly kind: 'done' | 'failed'; readonly message: string };

/** Registers the shop's domain, which the buttons of Apple Pay and Google Pay need. */
export function WalletDomainSection(): React.JSX.Element {
  const scope = useWalletRequestScope();
  const [domain, setDomain] = React.useState('');
  const [sending, setSending] = React.useState(false);
  const [result, setResult] = React.useState<DomainResult | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const name = domain.trim().toLowerCase();
    if (!DOMAIN.test(name)) {
      return setResult({ kind: 'failed', message: t('checkoutDomainInvalid') });
    }
    setSending(true);
    setResult(null);
    try {
      const rails = await registerCheckoutWalletDomain(scope, name);
      const message =
        rails.length > 0
          ? t('checkoutDomainDone', { domain: name, rails: rails.map(railLabel).join(', ') })
          : t('checkoutDomainNoRail');
      setResult({ kind: rails.length > 0 ? 'done' : 'failed', message });
    } catch (failure: unknown) {
      setResult({ kind: 'failed', message: errorText(failure, t('checkoutLoadFailed')) });
    }
    setSending(false);
  }

  return (
    <section className="checkout-card" aria-labelledby="checkout-domain">
      <h2 id="checkout-domain">{t('checkoutDomainTitle')}</h2>
      <p className="dashboard-form-hint">{t('checkoutDomainLead')}</p>
      <form
        className="checkout-form"
        aria-labelledby="checkout-domain"
        noValidate
        onSubmit={(event) => void submit(event)}
      >
        <CheckoutField
          label={t('checkoutDomainLabel')}
          value={domain}
          placeholder="shop.example.com"
          error={result?.kind === 'failed' ? result.message : undefined}
          hint={result?.kind === 'done' ? result.message : undefined}
          inputMode="url"
          disabled={sending}
          onChange={(value) => {
            setResult(null);
            setDomain(value);
          }}
        />
        <div className="dashboard-form-actions">
          <button
            type="submit"
            className="dashboard-pagination-button dashboard-pagination-button--with-icon"
            disabled={sending}
          >
            <Lock size={15} aria-hidden="true" />
            {sending ? t('checkoutWorking') : t('checkoutDomainSubmit')}
          </button>
        </div>
      </form>
    </section>
  );
}

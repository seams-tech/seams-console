import React from 'react';
import { Lock } from 'lucide-react';
import { t } from '@core/i18n';
import {
  canDashboardManageProjects,
  useDashboardConsoleSession,
} from '@core/dashboard/consoleSession';
import { DashboardPageSkeleton } from '@core/dashboard/components/DashboardSkeleton';
import { CheckoutField } from './CheckoutField';
import { errorText, methodLabel, railLabel, sortMethods } from './checkoutPresentation';
import {
  CheckoutRequestError,
  readCheckoutSettings,
  saveCheckoutConfig,
  type CheckoutConfig,
  type CheckoutSettings,
} from './consoleCheckoutApi';
import { EventSecretModal, EventSecretSection } from './EventSecret';
import { RailAccounts } from './RailAccounts';
import { WalletDomainSection } from './WalletDomain';
import './checkout.css';

const DEFAULT_VOUCHER_DAYS = 3;
const MAX_VOUCHER_DAYS = 60;
const DEVICE_WALLETS = ['apple_pay', 'google_pay'];

type Draft = {
  readonly routing: Readonly<Record<string, string>>;
  readonly eventUrl: string;
  readonly voucherDays: string;
};

type DraftErrors = { readonly eventUrl?: string; readonly voucherDays?: string };

type SaveState =
  | { readonly kind: 'idle' | 'saving' | 'saved' }
  | { readonly kind: 'failed'; readonly message: string };

function draftOf(config: CheckoutConfig | null): Draft {
  return {
    routing: config?.routing ?? {},
    eventUrl: config?.eventUrl ?? '',
    voucherDays: String(config?.voucherDays ?? DEFAULT_VOUCHER_DAYS),
  };
}

function isHttpsUrl(text: string): boolean {
  try {
    return new URL(text).protocol === 'https:';
  } catch {
    return false;
  }
}

function draftErrors({ eventUrl, voucherDays }: Draft): DraftErrors {
  const url = eventUrl.trim();
  const days = /^\d{1,2}$/.test(voucherDays.trim()) ? Number(voucherDays) : 0;
  return {
    ...(url && !isHttpsUrl(url) ? { eventUrl: t('checkoutEventUrlInvalid') } : {}),
    ...(days >= 1 && days <= MAX_VOUCHER_DAYS
      ? {}
      : { voucherDays: t('checkoutVoucherDaysInvalid') }),
  };
}

function MethodRow(props: {
  readonly method: string;
  readonly settings: CheckoutSettings;
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (rail: string) => void;
}): React.JSX.Element {
  const { method, settings, value, disabled, onChange } = props;
  const id = React.useId();
  const rails = settings.rails.filter((rail) => rail.methods.includes(method));
  const missing = value && !settings.accounts.some((account) => account.rail === value);
  return (
    <div className="checkout-method">
      <label htmlFor={id}>{methodLabel(method)}</label>
      <div>
        <select
          id={id}
          className="dashboard-input"
          aria-label={t('checkoutMethodsProvider', { method: methodLabel(method) })}
          aria-describedby={missing ? `${id}-note` : undefined}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        >
          {rails.map((rail) => (
            <option key={rail.rail} value={rail.rail}>
              {railLabel(rail.rail)}
            </option>
          ))}
          {value && !rails.some((rail) => rail.rail === value) ? (
            <option value={value}>{railLabel(value)}</option>
          ) : null}
          <option value="">{t('checkoutMethodOff')}</option>
        </select>
        {missing ? (
          <p className="dashboard-form-hint checkout-warning" id={`${id}-note`}>
            {t('checkoutMethodNoAccount', { rail: railLabel(value) })}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function ConfigForm(props: {
  readonly settings: CheckoutSettings;
  readonly canManage: boolean;
  /** The save made the checkout, and this is its event secret. */
  readonly onSecret: (secret: string) => void;
  readonly onSaved: () => Promise<void>;
}): React.JSX.Element {
  const { settings, canManage, onSecret, onSaved } = props;
  const { config } = settings;
  const [draft, setDraft] = React.useState<Draft>(() => draftOf(config));
  const [errors, setErrors] = React.useState<DraftErrors>({});
  const [save, setSave] = React.useState<SaveState>({ kind: 'idle' });
  const disabled = !canManage || save.kind === 'saving';
  const methods = sortMethods(settings.rails.flatMap((rail) => rail.methods));

  function edit(change: Partial<Draft>): void {
    setDraft((current) => ({ ...current, ...change }));
    setErrors({});
    setSave({ kind: 'idle' });
  }

  function route(method: string, rail: string): void {
    const { [method]: _, ...others } = draft.routing;
    edit({ routing: rail ? { ...others, [method]: rail } : others });
  }

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const found = draftErrors(draft);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setSave({ kind: 'saving' });
    try {
      // The save replaces all settings, so it must not undo the change of another member.
      const current = await readCheckoutSettings();
      if (JSON.stringify(current.config) !== JSON.stringify(config)) {
        setSave({ kind: 'failed', message: t('checkoutSettingsChanged') });
        return;
      }
      const secret = await saveCheckoutConfig({
        // The fields that this form does not show stay as they are.
        ...config,
        routing: draft.routing,
        eventUrl: draft.eventUrl.trim() || null,
        voucherDays: Number(draft.voucherDays),
      });
      if (secret) onSecret(secret);
      setSave({ kind: 'saved' });
      await onSaved();
    } catch (failure: unknown) {
      const unknown = failure instanceof CheckoutRequestError && failure.outcomeUnknown;
      const message = unknown
        ? t('checkoutChangeUnknown')
        : errorText(failure, t('checkoutLoadFailed'));
      setSave({ kind: 'failed', message });
    }
  }

  return (
    <form className="checkout-card" noValidate onSubmit={(event) => void submit(event)}>
      <section aria-labelledby="checkout-methods">
        <h2 id="checkout-methods">{t('checkoutMethodsTitle')}</h2>
        <div>
          {methods.map((method) => (
            <MethodRow
              key={method}
              method={method}
              settings={settings}
              value={draft.routing[method] ?? ''}
              disabled={disabled}
              onChange={(rail) => route(method, rail)}
            />
          ))}
        </div>
      </section>
      <section aria-labelledby="checkout-events">
        <h2 id="checkout-events">{t('checkoutEventsTitle')}</h2>
        <div className="checkout-columns">
          <CheckoutField
            label={t('checkoutEventUrl')}
            hint={t('checkoutEventUrlHint')}
            error={errors.eventUrl}
            value={draft.eventUrl}
            placeholder="https://shop.example.com/seams-events"
            inputMode="url"
            disabled={disabled}
            onChange={(eventUrl) => edit({ eventUrl })}
          />
          <CheckoutField
            label={t('checkoutVoucherDays')}
            hint={t('checkoutVoucherDaysHint')}
            error={errors.voucherDays}
            value={draft.voucherDays}
            inputMode="numeric"
            disabled={disabled}
            onChange={(voucherDays) => edit({ voucherDays })}
          />
        </div>
      </section>
      {save.kind === 'failed' ? (
        <p className="dashboard-form-alert" role="alert">
          {save.message}
        </p>
      ) : null}
      {save.kind === 'saved' ? (
        <p className="dashboard-form-hint" role="status">
          {t('checkoutSettingsSaved')}
        </p>
      ) : null}
      {canManage ? (
        <div className="dashboard-form-actions">
          <button
            type="submit"
            className="dashboard-pagination-button dashboard-pagination-button--primary dashboard-pagination-button--with-icon"
            disabled={save.kind === 'saving'}
          >
            <Lock size={15} aria-hidden="true" />
            {save.kind === 'saving' ? t('checkoutWorking') : t('checkoutSettingsSave')}
          </button>
        </div>
      ) : null}
    </form>
  );
}

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'ready'; readonly settings: CheckoutSettings };

export function CheckoutSettingsPage(): React.JSX.Element {
  const session = useDashboardConsoleSession();
  const canManage = canDashboardManageProjects(session.claims);
  const [load, setLoad] = React.useState<LoadState>({ kind: 'loading' });
  const [secret, setSecret] = React.useState<string | null>(null);

  const refresh = React.useCallback(async (): Promise<void> => {
    try {
      setLoad({ kind: 'ready', settings: await readCheckoutSettings() });
    } catch (error: unknown) {
      const message = errorText(error, t('checkoutLoadFailed'));
      // Settings that are on the screen stay there when a later read fails.
      setLoad((current) => (current.kind === 'ready' ? current : { kind: 'failed', message }));
    }
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  const settings = load.kind === 'ready' ? load.settings : null;
  const { routing = {} } = settings?.config ?? {};
  const deviceWallets = DEVICE_WALLETS.some((method) => routing[method]);
  return (
    <section className="dashboard-view checkout-page checkout-settings">
      {load.kind === 'loading' ? (
        <DashboardPageSkeleton label={t('checkoutLoading')} metrics={2} rows={4} columns={2} />
      ) : null}
      {load.kind === 'failed' ? (
        <p className="dashboard-form-alert" role="alert">
          {load.message}
        </p>
      ) : null}
      {settings ? (
        <>
          {!canManage && !session.loading ? (
            <p className="dashboard-form-alert dashboard-form-alert--notice" role="status">
              {t('checkoutSettingsReadOnly')}
            </p>
          ) : null}
          <RailAccounts settings={settings} canManage={canManage} onConnected={refresh} />
          <ConfigForm
            settings={settings}
            canManage={canManage}
            onSecret={setSecret}
            onSaved={refresh}
          />
          {deviceWallets && canManage ? <WalletDomainSection /> : null}
          {settings.config && canManage ? <EventSecretSection onMade={setSecret} /> : null}
        </>
      ) : null}
      {secret ? <EventSecretModal secret={secret} onSaved={() => setSecret(null)} /> : null}
    </section>
  );
}

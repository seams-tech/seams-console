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
import { useWalletRequestScope } from '../consoleWalletHttp';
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

/** A draft, and the settings that it came from with their version. A save names the version. */
type Form = {
  readonly base: CheckoutConfig | null;
  readonly version: number;
  readonly draft: Draft;
};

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

function formOf(config: CheckoutConfig | null, version: number): Form {
  return { base: config, version, draft: draftOf(config) };
}

const same = (one: unknown, other: unknown): boolean =>
  JSON.stringify(one) === JSON.stringify(other);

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
  const { config, configVersion } = settings;
  const scope = useWalletRequestScope();
  const [form, setForm] = React.useState<Form>(() => formOf(config, configVersion));
  const { draft } = form;
  const [errors, setErrors] = React.useState<DraftErrors>({});
  const [save, setSave] = React.useState<SaveState>({ kind: 'idle' });
  const disabled = !canManage || save.kind === 'saving';
  const methods = sortMethods(settings.rails.flatMap((rail) => rail.methods));

  // A newer read replaces a draft that the member did not change. A changed draft keeps the
  // version that it came from, so the checkout refuses its save after the change of another member.
  React.useEffect(() => {
    setForm((current) =>
      current.version === configVersion || !same(current.draft, draftOf(current.base))
        ? current
        : formOf(config, configVersion),
    );
  }, [config, configVersion]);

  function edit(change: Partial<Draft>): void {
    setForm((current) => ({ ...current, draft: { ...current.draft, ...change } }));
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
      const saved = await saveCheckoutConfig(scope, form.version, {
        // The fields that this form does not show stay as they are.
        ...form.base,
        routing: draft.routing,
        eventUrl: draft.eventUrl.trim() || null,
        voucherDays: Number(draft.voucherDays),
      });
      setForm(formOf(saved.config, saved.configVersion));
      if (saved.eventSecret) onSecret(saved.eventSecret);
      setSave({ kind: 'saved' });
      await onSaved();
    } catch (failure: unknown) {
      const unknown = failure instanceof CheckoutRequestError && failure.outcomeUnknown;
      // The first save makes the event secret, and no route gives it again.
      const lost = form.base === null ? t('checkoutFirstSaveUnknown') : t('checkoutChangeUnknown');
      setSave({
        kind: 'failed',
        message: unknown ? lost : errorText(failure, t('checkoutLoadFailed')),
      });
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
  const scope = useWalletRequestScope();
  const [load, setLoad] = React.useState<LoadState>({ kind: 'loading' });
  const [secret, setSecret] = React.useState<string | null>(null);

  const refresh = React.useCallback(async (): Promise<void> => {
    try {
      setLoad({ kind: 'ready', settings: await readCheckoutSettings(scope) });
    } catch (error: unknown) {
      const message = errorText(error, t('checkoutLoadFailed'));
      // Settings that are on the screen stay there when a later read fails.
      setLoad((current) => (current.kind === 'ready' ? current : { kind: 'failed', message }));
    }
  }, [scope]);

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

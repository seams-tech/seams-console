import React from 'react';
import { Lock } from 'lucide-react';
import { t } from '@core/i18n';
import { errorText } from './checkoutPresentation';
import { CheckoutRequestError } from './consoleCheckoutApi';

/** Where the save of one card of the settings page stands. */
export type SaveState =
  | { readonly kind: 'idle' | 'saving' | 'saved' }
  | { readonly kind: 'failed'; readonly message: string };

/**
 * The text of a save that failed. With no answer the save can be made or not made. The first
 * save makes the event secret, and no route gives it again.
 */
export function saveFailedText(failure: unknown, firstSave: boolean): string {
  if (failure instanceof CheckoutRequestError && failure.outcomeUnknown) {
    return firstSave ? t('checkoutFirstSaveUnknown') : t('checkoutChangeUnknown');
  }
  return errorText(failure, t('checkoutLoadFailed'));
}

/**
 * The result of the last save, and the save button. `children` go before the button. The button
 * waits while another card of the page saves (`busy`).
 */
export function SaveActions(props: {
  readonly save: SaveState;
  readonly canManage: boolean;
  readonly busy: boolean;
  readonly children?: React.ReactNode;
}): React.JSX.Element {
  const { save, canManage, busy, children } = props;
  return (
    <>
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
          {children}
          <button
            type="submit"
            className="dashboard-pagination-button dashboard-pagination-button--primary dashboard-pagination-button--with-icon"
            disabled={save.kind === 'saving' || busy}
          >
            <Lock size={15} aria-hidden="true" />
            {save.kind === 'saving' ? t('checkoutWorking') : t('checkoutSettingsSave')}
          </button>
        </div>
      ) : null}
    </>
  );
}

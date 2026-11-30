import React from 'react';
import { Lock } from 'lucide-react';
import { toast } from 'sonner';
import { t } from '@core/i18n';
import {
  DashboardInlineModal,
  DashboardModalCloseButton,
} from '@core/dashboard/components/DashboardInlineModal';
import { formatDashboardTimestamp } from '@core/dashboard/utils/timestamps';
import { CheckoutBadges } from './CheckoutBadges';
import { CheckoutField } from './CheckoutField';
import {
  errorText,
  formatMoney,
  mainAttempt,
  parseMoney,
  plainMoney,
  railLabel,
  refundBadge,
  refundableAmount,
} from './checkoutPresentation';
import {
  CheckoutRequestError,
  decideCheckoutRefund,
  refundCheckoutOrder,
  type CheckoutOrder,
  type CheckoutOrderDetail,
  type CheckoutRefund,
} from './consoleCheckoutApi';
import { useWalletRequestScope } from '../consoleWalletHttp';

function refundError(error: unknown): string {
  if (error instanceof CheckoutRequestError && error.outcomeUnknown) {
    return t('checkoutRefundUnknown');
  }
  return errorText(error, t('checkoutLoadFailed'));
}

function announce(order: CheckoutOrder, reference: string): void {
  const refund = order.refunds.find((candidate) => candidate.reference === reference);
  if (refund?.state === 'succeeded') toast.success(t('checkoutRefundDone'));
  if (refund?.state === 'pending') toast.success(t('checkoutRefundSent'));
  if (refund?.state === 'failed') toast.error(t('checkoutRefundRefused'));
}

/**
 * A new refund. Its name makes a repeat the same refund, so after a request with no answer the
 * fields stay as they are and cannot change: the member can only send the same refund again.
 * Another name would be a second refund.
 */
function RefundForm(props: {
  readonly order: CheckoutOrder;
  readonly left: number;
  readonly onChanged: () => Promise<void>;
}): React.JSX.Element {
  const { order, left, onChanged } = props;
  const { currency } = order;
  const scope = useWalletRequestScope();
  const [amount, setAmount] = React.useState('');
  const [reference, setReference] = React.useState('');
  const [error, setError] = React.useState('');
  const [sending, setSending] = React.useState(false);
  // The request of the fields had no answer. Only then can a name that the order has be sent.
  const [unanswered, setUnanswered] = React.useState(false);

  function edit(set: (value: string) => void): (value: string) => void {
    return (value) => {
      setError('');
      set(value);
    };
  }

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const minor = parseMoney(amount, currency);
    const name = reference.trim();
    const used = order.refunds.some((refund) => refund.reference === name);
    if (!unanswered && (minor === null || minor < 1 || minor > left)) {
      const min = formatMoney({ amount: 1, currency });
      const max = formatMoney({ amount: left, currency });
      return setError(t('checkoutRefundAmountInvalid', { min, max }));
    }
    if (!name) return setError(t('checkoutRefundReferenceMissing'));
    if (used && !unanswered) return setError(t('checkoutRefundReferenceUsed'));
    setSending(true);
    setError('');
    try {
      const made = await refundCheckoutOrder(scope, order.id, { reference: name, amount: minor! });
      announce(made, name);
      setAmount('');
      setReference('');
      setUnanswered(false);
    } catch (failure: unknown) {
      setError(refundError(failure));
      // Only an answer of the Console or the checkout opens the fields again. A cancelled passkey
      // or an answer that the page cannot read says nothing about the refund.
      const unknown = failure instanceof CheckoutRequestError ? failure.outcomeUnknown : null;
      setUnanswered((was) => unknown ?? was);
    }
    await onChanged();
    setSending(false);
  }

  return (
    <form className="checkout-form" onSubmit={(event) => void submit(event)} noValidate>
      <CheckoutField
        label={t('checkoutRefundAmountLabel', { amount: formatMoney({ amount: left, currency }) })}
        value={amount}
        placeholder={plainMoney({ amount: left, currency })}
        inputMode="decimal"
        disabled={sending || unanswered}
        onChange={edit(setAmount)}
      />
      <CheckoutField
        label={t('checkoutRefundReferenceLabel')}
        value={reference}
        placeholder="return-7"
        maxLength={200}
        disabled={sending || unanswered}
        onChange={edit(setReference)}
      />
      {error ? (
        <p className="dashboard-form-hint dashboard-form-hint--error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="dashboard-form-actions">
        <button
          type="submit"
          className="dashboard-pagination-button dashboard-pagination-button--primary dashboard-pagination-button--with-icon"
          disabled={sending}
        >
          <Lock size={15} aria-hidden="true" />
          {sending ? t('checkoutWorking') : t('checkoutRefundSubmit')}
        </button>
      </div>
    </form>
  );
}

const RESULTS = ['succeeded', 'failed'] as const;

/** The member looked at the provider, and says what became of a refund that has no result. */
function DecideModal(props: {
  readonly order: CheckoutOrder;
  readonly refund: CheckoutRefund;
  readonly onClose: () => void;
  readonly onChanged: () => Promise<void>;
}): React.JSX.Element {
  const { order, refund, onClose, onChanged } = props;
  const titleId = React.useId();
  const scope = useWalletRequestScope();
  const [state, setState] = React.useState<(typeof RESULTS)[number] | null>(null);
  const [error, setError] = React.useState('');
  const [sending, setSending] = React.useState(false);
  const rail = railLabel(mainAttempt(order)?.rail ?? '');
  const close = (): void => {
    if (!sending) onClose();
  };

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!state) return setError(t('checkoutDecideChoose'));
    setSending(true);
    setError('');
    try {
      await decideCheckoutRefund(scope, order.id, { reference: refund.reference, state });
      toast.success(t('checkoutDecideDone'));
      onClose();
    } catch (failure: unknown) {
      setError(errorText(failure, t('checkoutLoadFailed')));
    }
    await onChanged();
    setSending(false);
  }

  return (
    <DashboardInlineModal
      isOpen
      ariaLabel={t('checkoutRefundDecide')}
      ariaLabelledBy={titleId}
      onRequestClose={close}
    >
      <div className="dashboard-modal__header">
        <h2 id={titleId}>{t('checkoutDecideTitle', { reference: refund.reference })}</h2>
        <DashboardModalCloseButton
          ariaLabel={t('checkoutClose')}
          onClick={close}
          disabled={sending}
        />
      </div>
      <form className="checkout-form" onSubmit={(event) => void submit(event)}>
        <p className="dashboard-modal__lede">
          {t('checkoutDecideLead', {
            rail,
            amount: formatMoney({ amount: refund.amount, currency: order.currency }),
          })}
        </p>
        {RESULTS.map((result) => (
          <label key={result} className="checkout-choice">
            <input
              type="radio"
              name="refund-result"
              value={result}
              checked={state === result}
              disabled={sending}
              onChange={() => {
                setError('');
                setState(result);
              }}
            />
            <span>
              <strong>
                {t(result === 'succeeded' ? 'checkoutDecideMade' : 'checkoutDecideNotMade')}
              </strong>
              <span className="dashboard-form-hint">
                {t(result === 'succeeded' ? 'checkoutDecideMadeHint' : 'checkoutDecideNotMadeHint')}
              </span>
            </span>
          </label>
        ))}
        {error ? (
          <p className="dashboard-form-hint dashboard-form-hint--error" role="alert">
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
            {sending ? t('checkoutWorking') : t('checkoutDecideSubmit')}
          </button>
        </div>
      </form>
    </DashboardInlineModal>
  );
}

function RefundRow(props: {
  readonly order: CheckoutOrder;
  readonly refund: CheckoutRefund;
  readonly canDecide: boolean;
  readonly canEdit: boolean;
  readonly onChanged: () => Promise<void>;
}): React.JSX.Element {
  const { order, refund, canDecide, canEdit, onChanged } = props;
  const scope = useWalletRequestScope();
  const [sending, setSending] = React.useState(false);
  const [deciding, setDeciding] = React.useState(false);
  const [error, setError] = React.useState('');

  // The same request again: it reads the result, or sends a refund that the provider does not have.
  async function check(): Promise<void> {
    setSending(true);
    setError('');
    try {
      const { reference, amount } = refund;
      announce(await refundCheckoutOrder(scope, order.id, { reference, amount }), reference);
    } catch (failure: unknown) {
      setError(refundError(failure));
    }
    await onChanged();
    setSending(false);
  }

  return (
    <li>
      <div className="checkout-list-line">
        <span className="checkout-refund-name">
          {refund.reference}{' '}
          <span className="checkout-number">
            {formatMoney({ amount: refund.amount, currency: order.currency })}
          </span>
        </span>
        <CheckoutBadges badges={[refundBadge(refund, canDecide)]} />
      </div>
      <p className="dashboard-form-hint">{formatDashboardTimestamp(refund.createdAtMs)}</p>
      {canEdit && refund.state === 'pending' ? (
        <div className="dashboard-form-actions">
          <button
            type="button"
            className="dashboard-pagination-button"
            disabled={sending}
            onClick={() => void check()}
          >
            {sending ? t('checkoutWorking') : t('checkoutRefundCheck')}
          </button>
          {canDecide ? (
            <button
              type="button"
              className="dashboard-pagination-button"
              disabled={sending}
              onClick={() => setDeciding(true)}
            >
              {t('checkoutRefundDecide')}
            </button>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p className="dashboard-form-hint dashboard-form-hint--error" role="alert">
          {error}
        </p>
      ) : null}
      {deciding ? (
        <DecideModal
          order={order}
          refund={refund}
          onClose={() => {
            setDeciding(false);
            setError('');
          }}
          onChanged={onChanged}
        />
      ) : null}
    </li>
  );
}

export function RefundPanel(props: {
  readonly detail: CheckoutOrderDetail;
  readonly canEdit: boolean;
  readonly onChanged: () => Promise<void>;
}): React.JSX.Element {
  const { detail, canEdit, onChanged } = props;
  const { order, refundsToDecide } = detail;
  const left = refundableAmount(order);
  return (
    <section aria-labelledby="checkout-refunds" className="checkout-column">
      <h3 id="checkout-refunds">{t('checkoutRefundsTitle')}</h3>
      {order.refunds.length === 0 && !(canEdit && left > 0) ? (
        <p className="dashboard-form-hint">{t('checkoutRefundNone')}</p>
      ) : null}
      {order.refunds.length > 0 ? (
        <ul className="checkout-list">
          {order.refunds.map((refund) => (
            <RefundRow
              key={refund.id}
              order={order}
              refund={refund}
              canDecide={refundsToDecide.includes(refund.reference)}
              canEdit={canEdit}
              onChanged={onChanged}
            />
          ))}
        </ul>
      ) : null}
      {canEdit && left > 0 ? <RefundForm order={order} left={left} onChanged={onChanged} /> : null}
    </section>
  );
}

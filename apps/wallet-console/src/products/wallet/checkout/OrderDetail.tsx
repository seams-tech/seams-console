import React from 'react';
import { toast } from 'sonner';
import { t } from '@core/i18n';
import {
  canDashboardEditProject,
  useDashboardConsoleSession,
} from '@core/dashboard/consoleSession';
import { DashboardPageSkeleton } from '@core/dashboard/components/DashboardSkeleton';
import { useDashboardSelectedContext } from '@core/dashboard/selectedContext';
import { formatDashboardTimestamp } from '@core/dashboard/utils/timestamps';
import { useSiteRouter } from '@core/router/useSiteRouter';
import { CheckoutBadges } from './CheckoutBadges';
import {
  attemptBadge,
  attemptLabel,
  errorText,
  formatMoney,
  orderBadges,
  railLabel,
} from './checkoutPresentation';
import { checkoutOrdersHref } from './checkoutRoutes';
import {
  CheckoutRequestError,
  endCheckoutReview,
  readCheckoutOrder,
  type CheckoutOrderDetail,
  type CheckoutUnexpectedPayment,
} from './consoleCheckoutApi';
import { useWalletRequestScope } from '../consoleWalletHttp';
import { RefundPanel } from './RefundPanel';

type DetailState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'ready'; readonly detail: CheckoutOrderDetail };

function unexpectedPlace({ place, rail }: CheckoutUnexpectedPayment): string | null {
  if (place === 'payment') return t('checkoutReviewPlacePayment');
  return place === 'balance' ? t('checkoutReviewPlaceBalance', { rail: railLabel(rail) }) : null;
}

function UnexpectedPayments(props: {
  readonly payments: readonly CheckoutUnexpectedPayment[];
}): React.JSX.Element {
  return (
    <ul className="checkout-unexpected">
      {props.payments.map((payment) => (
        <li key={payment.id}>
          <strong>
            {t('checkoutReviewItem', {
              amount: formatMoney(payment),
              rail: railLabel(payment.rail),
              time: formatDashboardTimestamp(payment.createdAtMs),
            })}
          </strong>{' '}
          {unexpectedPlace(payment) ??
            t(
              payment.reason === 'wrong_amount'
                ? 'checkoutReviewWrongAmount'
                : 'checkoutReviewNotActive',
            )}
        </li>
      ))}
    </ul>
  );
}

function ReviewNotice(props: {
  readonly detail: CheckoutOrderDetail;
  readonly canEdit: boolean;
  readonly onChanged: () => Promise<void>;
}): React.JSX.Element {
  const { detail, canEdit, onChanged } = props;
  const scope = useWalletRequestScope();
  const [ending, setEnding] = React.useState(false);
  const [error, setError] = React.useState('');

  async function end(): Promise<void> {
    setEnding(true);
    setError('');
    try {
      await endCheckoutReview(scope, detail.order.id, detail.reviewVersion);
      toast.success(t('checkoutReviewEnded'));
    } catch (failure: unknown) {
      setError(errorText(failure, t('checkoutLoadFailed')));
    }
    // Also after a refusal: the order can have a newer cause that the member has to see.
    await onChanged();
    setEnding(false);
  }

  const money = detail.unexpectedPayments.length > 0;
  return (
    <div className="checkout-review" role="group" aria-label={t('checkoutStateNeedsReview')}>
      <p>{t(money ? 'checkoutReviewMoney' : 'checkoutReviewRefund')}</p>
      {money ? <UnexpectedPayments payments={detail.unexpectedPayments} /> : null}
      {canEdit ? (
        <button
          type="button"
          className="dashboard-pagination-button"
          disabled={ending}
          onClick={() => void end()}
        >
          {ending ? t('checkoutWorking') : t('checkoutReviewEnd')}
        </button>
      ) : null}
      {error ? (
        <p className="dashboard-form-hint dashboard-form-hint--error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function Payments(props: { readonly detail: CheckoutOrderDetail }): React.JSX.Element {
  const { attempts } = props.detail.order;
  return (
    <section aria-labelledby="checkout-payments" className="checkout-column">
      <h3 id="checkout-payments">{t('checkoutOrderPayments')}</h3>
      {attempts.length === 0 ? (
        <p className="dashboard-form-hint">{t('checkoutOrderNoPayments')}</p>
      ) : null}
      <ul className="checkout-list">
        {[...attempts].reverse().map((attempt) => (
          <li key={attempt.id}>
            <div className="checkout-list-line">
              <span>{attemptLabel(attempt)}</span>
              <CheckoutBadges badges={[attemptBadge(attempt.state)]} />
            </div>
            <p className="dashboard-form-hint">{formatDashboardTimestamp(attempt.createdAtMs)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function OrderDetail(props: {
  readonly orderId: string;
  readonly needsReview: boolean;
}): React.JSX.Element {
  const { orderId, needsReview } = props;
  const { linkProps } = useSiteRouter();
  const session = useDashboardConsoleSession();
  const { project } = useDashboardSelectedContext();
  const canEdit = canDashboardEditProject(session.claims, project);
  const scope = useWalletRequestScope();
  const [state, setState] = React.useState<DetailState>({ kind: 'loading' });
  const lastRead = React.useRef(0);

  const load = React.useCallback(async (): Promise<void> => {
    const read = ++lastRead.current;
    try {
      const detail = await readCheckoutOrder(scope, orderId);
      // An older read can answer after a newer one.
      if (read === lastRead.current) setState({ kind: 'ready', detail });
    } catch (error: unknown) {
      const missing = error instanceof CheckoutRequestError && error.code === 'not_found';
      const message = missing
        ? t('checkoutOrderNotFound')
        : errorText(error, t('checkoutLoadFailed'));
      if (read !== lastRead.current) return;
      // An order that is on the screen stays there when a later read fails.
      setState((current) => {
        if (current.kind !== 'ready') return { kind: 'failed', message };
        toast.error(message);
        return current;
      });
    }
  }, [orderId, scope]);

  React.useEffect(() => {
    void load();
    return () => {
      lastRead.current += 1;
    };
  }, [load]);

  return (
    <section className="dashboard-view checkout-page">
      <a
        className="dashboard-inline-link checkout-back"
        {...linkProps(checkoutOrdersHref(needsReview))}
      >
        {t('checkoutOrderBack')}
      </a>
      {state.kind === 'loading' ? (
        <DashboardPageSkeleton label={t('checkoutOrderLoading')} metrics={0} rows={3} columns={2} />
      ) : null}
      {state.kind === 'failed' ? (
        <p className="dashboard-form-alert" role="alert">
          {state.message}
        </p>
      ) : null}
      {state.kind === 'ready' ? (
        <article className="checkout-card" aria-labelledby="checkout-order-title">
          <header className="checkout-order-head">
            <div>
              <h2 id="checkout-order-title">{state.detail.order.reference}</h2>
              <p className="dashboard-form-hint">
                {state.detail.order.customerEmail ?? t('checkoutOrderNoEmail')}
              </p>
              <p className="dashboard-form-hint">
                {t('checkoutOrderCreated', {
                  time: formatDashboardTimestamp(state.detail.order.createdAtMs),
                })}
              </p>
            </div>
            <div className="checkout-order-amount">
              <strong>{formatMoney(state.detail.order)}</strong>
              <CheckoutBadges badges={orderBadges(state.detail.order)} />
            </div>
          </header>
          {state.detail.order.needsReview ? (
            <ReviewNotice detail={state.detail} canEdit={canEdit} onChanged={load} />
          ) : null}
          <div className="checkout-columns">
            <Payments detail={state.detail} />
            <RefundPanel detail={state.detail} canEdit={canEdit} onChanged={load} />
          </div>
          {!state.detail.order.needsReview && state.detail.unexpectedPayments.length > 0 ? (
            <section aria-labelledby="checkout-unexpected" className="checkout-column">
              <h3 id="checkout-unexpected">{t('checkoutOrderUnexpected')}</h3>
              <UnexpectedPayments payments={state.detail.unexpectedPayments} />
            </section>
          ) : null}
        </article>
      ) : null}
    </section>
  );
}

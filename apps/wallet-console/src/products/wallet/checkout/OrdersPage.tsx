import React from 'react';
import { t } from '@core/i18n';
import { useSiteRouter } from '@core/router/useSiteRouter';
import { formatDashboardTimestamp } from '@core/dashboard/utils/timestamps';
import { DASHBOARD_EMPTY_VALUE } from '@core/dashboard/utils/statusTone';
import {
  DashboardTable,
  DashboardTableCell,
  DashboardTableHeader,
  DashboardTableHeaderCell,
  DashboardTableRow,
  DashboardTableState,
  dashboardTableColumns,
} from '@core/dashboard/components/DashboardTable';
import { DashboardTableSkeletonRows } from '@core/dashboard/components/DashboardSkeleton';
import { CheckoutBadges } from './CheckoutBadges';
import {
  attemptLabel,
  errorText,
  formatMoney,
  mainAttempt,
  orderBadges,
} from './checkoutPresentation';
import { checkoutOrdersHref, readCheckoutOrdersView } from './checkoutRoutes';
import { ORDERS_PAGE_SIZE, listCheckoutOrders, type CheckoutOrder } from './consoleCheckoutApi';
import { useWalletRequestScope } from '../consoleWalletHttp';
import { OrderDetail } from './OrderDetail';
import './checkout.css';

const COLUMNS = dashboardTableColumns(1.3, 0.8, 1.1, 1.2);

type OrdersState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly message: string }
  | {
      readonly kind: 'ready';
      readonly orders: readonly CheckoutOrder[];
      /** The last page was full, so there can be older orders. */
      readonly more: boolean;
      readonly older: 'idle' | 'loading' | { readonly message: string };
    };

function readyState(orders: readonly CheckoutOrder[], pageLength: number): OrdersState {
  return { kind: 'ready', orders, more: pageLength === ORDERS_PAGE_SIZE, older: 'idle' };
}

function OrderRow(props: {
  readonly order: CheckoutOrder;
  readonly needsReview: boolean;
}): React.JSX.Element {
  const { order, needsReview } = props;
  const { linkProps } = useSiteRouter();
  const attempt = mainAttempt(order);
  // The list has room for one state: the one that needs the merchant, or what happened to the money.
  const [badge] = orderBadges(order);
  return (
    <DashboardTableRow>
      <DashboardTableCell>
        <a
          className="dashboard-inline-link checkout-order-link"
          {...linkProps(checkoutOrdersHref(needsReview, order.id))}
        >
          {order.reference}
        </a>
        <span className="dashboard-form-hint">{formatDashboardTimestamp(order.createdAtMs)}</span>
      </DashboardTableCell>
      <DashboardTableCell>{formatMoney(order)}</DashboardTableCell>
      <DashboardTableCell>
        {attempt ? attemptLabel(attempt) : DASHBOARD_EMPTY_VALUE}
      </DashboardTableCell>
      <DashboardTableCell>
        <CheckoutBadges badges={badge ? [badge] : []} />
      </DashboardTableCell>
    </DashboardTableRow>
  );
}

function OrderList(props: { readonly needsReview: boolean }): React.JSX.Element {
  const { needsReview } = props;
  const { go } = useSiteRouter();
  const scope = useWalletRequestScope();
  const [state, setState] = React.useState<OrdersState>({ kind: 'loading' });

  React.useEffect(() => {
    let cancelled = false;
    setState({ kind: 'loading' });
    listCheckoutOrders(scope, { needsReview })
      .then((orders) => {
        if (!cancelled) setState(readyState(orders, orders.length));
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setState({ kind: 'failed', message: errorText(error, t('checkoutLoadFailed')) });
      });
    return () => {
      cancelled = true;
    };
  }, [needsReview, scope]);

  async function showOlder(): Promise<void> {
    if (state.kind !== 'ready') return;
    const { orders } = state;
    setState({ ...state, older: 'loading' });
    try {
      const page = await listCheckoutOrders(scope, { needsReview, before: orders.at(-1)?.id });
      setState(readyState([...orders, ...page], page.length));
    } catch (error: unknown) {
      setState({ ...state, older: { message: errorText(error, t('checkoutLoadFailed')) } });
    }
  }

  return (
    <section className="dashboard-view checkout-page">
      <label className="checkout-filter">
        <input
          type="checkbox"
          checked={needsReview}
          onChange={(event) => go(checkoutOrdersHref(event.target.checked))}
        />
        {t('checkoutOrdersReviewOnly')}
      </label>
      <DashboardTable
        ariaLabel={t('checkoutOrdersTable')}
        columns={COLUMNS}
        className="checkout-orders"
      >
        <DashboardTableHeader>
          <DashboardTableHeaderCell>{t('checkoutOrdersColOrder')}</DashboardTableHeaderCell>
          <DashboardTableHeaderCell>{t('checkoutOrdersColAmount')}</DashboardTableHeaderCell>
          <DashboardTableHeaderCell>{t('checkoutOrdersColMethod')}</DashboardTableHeaderCell>
          <DashboardTableHeaderCell>{t('checkoutOrdersColState')}</DashboardTableHeaderCell>
        </DashboardTableHeader>
        {state.kind === 'loading' ? (
          <DashboardTableSkeletonRows label={t('checkoutOrdersLoading')} columns={COLUMNS.length} />
        ) : null}
        {state.kind === 'failed' ? (
          <DashboardTableState>{state.message}</DashboardTableState>
        ) : null}
        {state.kind === 'ready' && state.orders.length === 0 ? (
          <DashboardTableState>
            {t(needsReview ? 'checkoutOrdersNoReview' : 'checkoutOrdersEmpty')}
          </DashboardTableState>
        ) : null}
        {state.kind === 'ready'
          ? state.orders.map((order) => (
              <OrderRow key={order.id} order={order} needsReview={needsReview} />
            ))
          : null}
      </DashboardTable>
      {state.kind === 'ready' && state.more ? (
        <div className="checkout-older">
          <button
            type="button"
            className="dashboard-pagination-button"
            disabled={state.older === 'loading'}
            onClick={() => void showOlder()}
          >
            {state.older === 'loading' ? t('checkoutOrdersLoading') : t('checkoutOrdersOlder')}
          </button>
          {typeof state.older === 'object' ? (
            <p className="dashboard-form-hint dashboard-form-hint--error" role="alert">
              {t('checkoutOrdersOlderFailed', { message: state.older.message })}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

export function CheckoutOrdersPage(): React.JSX.Element {
  const view = readCheckoutOrdersView(window.location);
  if (view.kind === 'order') {
    return <OrderDetail key={view.orderId} orderId={view.orderId} needsReview={view.needsReview} />;
  }
  // Each filter has a list of its own, so a late page of one list never joins the other.
  return <OrderList key={String(view.needsReview)} needsReview={view.needsReview} />;
}

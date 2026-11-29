export const CHECKOUT_ORDERS_ROUTE = '/dashboard/checkout/orders';
export const CHECKOUT_SETTINGS_ROUTE = '/dashboard/checkout/settings';

/* The list and one order are one sidebar item. The filter of the list stays in the URL, so the way
   back from an order shows the same list. */

export type CheckoutOrdersView =
  | { readonly kind: 'list'; readonly needsReview: boolean }
  | { readonly kind: 'order'; readonly orderId: string; readonly needsReview: boolean };

export function isCheckoutOrdersPath(pathname: string): boolean {
  return pathname === CHECKOUT_ORDERS_ROUTE || pathname.startsWith(`${CHECKOUT_ORDERS_ROUTE}/`);
}

export function readCheckoutOrdersView(location: Location): CheckoutOrdersView {
  const needsReview = new URLSearchParams(location.search).get('needsReview') === '1';
  const match = /^\/dashboard\/checkout\/orders\/([A-Za-z0-9_-]+)\/?$/.exec(location.pathname);
  return match ? { kind: 'order', orderId: match[1]!, needsReview } : { kind: 'list', needsReview };
}

export function checkoutOrdersHref(needsReview: boolean, orderId?: string): string {
  const path = orderId ? `${CHECKOUT_ORDERS_ROUTE}/${orderId}` : CHECKOUT_ORDERS_ROUTE;
  return needsReview ? `${path}?needsReview=1` : path;
}

import React from 'react';
import { DashboardTableStatus } from '@core/dashboard/components/DashboardTable';
import type { CheckoutBadge } from './checkoutPresentation';

export function CheckoutBadges(props: {
  readonly badges: readonly CheckoutBadge[];
}): React.JSX.Element {
  return (
    <span className="checkout-badges">
      {props.badges.map((badge) => (
        <DashboardTableStatus key={badge.label} tone={badge.tone}>
          {badge.label}
        </DashboardTableStatus>
      ))}
    </span>
  );
}

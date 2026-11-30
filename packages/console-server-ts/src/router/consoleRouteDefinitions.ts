export type ConsoleRouteMethod = 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT';

export type ConsoleRouteRequirement =
  | 'authenticated'
  | 'owner'
  | 'members.read'
  | 'members.manage'
  | 'projects.manage'
  | 'projects.list'
  | 'project.view'
  | 'project.edit'
  | 'billing.view'
  | 'billing.manage'
  | 'platform.support'
  // Tenant derivation-root mutations additionally require server-issued
  // fresh step-up evidence, which session claims cannot express. The
  // requirement is in the route table so a policy test can assert that every
  // such route carries it.
  | 'owner.step_up'
  // The tenant-root refresh route keeps its existing `projects.manage`
  // audience and gains step-up.
  | 'projects.manage.step_up';

export interface ConsoleRouteDefinition {
  readonly id: string;
  readonly surface: 'console';
  readonly method: ConsoleRouteMethod;
  readonly path: string;
  readonly auth: {
    readonly plane: 'console';
    readonly requirement: ConsoleRouteRequirement;
  };
  readonly metering: { readonly kind: 'none' };
  readonly summary: string;
}

export type ConsoleRouteTuple = readonly [id: string, method: ConsoleRouteMethod, path: string];

const AUTHENTICATED_ROUTES: readonly ConsoleRouteTuple[] = [
  ['console_session_get', 'GET', '/console/session'],
  ['console_account_profile_get', 'GET', '/console/account/profile'],
  ['console_account_profile_patch', 'PATCH', '/console/account/profile'],
  ['console_account_organizations_list', 'GET', '/console/account/organizations'],
  ['console_account_organizations_create', 'POST', '/console/account/organizations'],
  ['console_org_get', 'GET', '/console/org'],
  [
    'console_account_organizations_switch_context',
    'POST',
    '/console/account/organizations/:orgId/switch-context',
  ],
  [
    'console_account_invitations_accept',
    'POST',
    '/console/account/invitations/:invitationId/accept',
  ],
  [
    'console_account_invitations_decline',
    'POST',
    '/console/account/invitations/:invitationId/decline',
  ],
  ['console_organization_leave', 'POST', '/console/organization/leave'],
  ['console_onboarding_state_get', 'GET', '/console/onboarding/state'],
];

const OWNER_ROUTES: readonly ConsoleRouteTuple[] = [
  ['console_onboarding_organization_create', 'POST', '/console/onboarding/organization'],
  ['console_webhooks_list', 'GET', '/console/webhooks'],
  ['console_webhooks_deliveries_list', 'GET', '/console/webhooks/:id/deliveries'],
  ['console_webhooks_attempts_list', 'GET', '/console/webhooks/:id/attempts'],
  ['console_webhooks_dead_letters_list', 'GET', '/console/webhooks/:id/dead-letters'],
  ['console_webhooks_create', 'POST', '/console/webhooks'],
  ['console_webhooks_update', 'PATCH', '/console/webhooks/:id'],
  ['console_webhooks_delete', 'DELETE', '/console/webhooks/:id'],
  ['console_webhooks_replay', 'POST', '/console/webhooks/:id/replay'],
  ['console_webhooks_test', 'POST', '/console/webhooks/:id/test'],
  ['console_webhooks_rotate_secret', 'POST', '/console/webhooks/:id/rotate-secret'],
  ['console_account_organizations_delete', 'DELETE', '/console/account/organizations/:orgId'],
  [
    'console_organization_membership_change_role',
    'POST',
    '/console/organization/memberships/:membershipId/change-role',
  ],
  [
    'console_organization_membership_admin_permissions',
    'PATCH',
    '/console/organization/memberships/:membershipId/admin-permissions',
  ],
  ['console_enterprise_isolation_trigger', 'POST', '/console/isolation/trigger'],
];

const MEMBERS_READ_ROUTES: readonly ConsoleRouteTuple[] = [
  ['console_organization_memberships_list', 'GET', '/console/organization/memberships'],
  ['console_organization_invitations_list', 'GET', '/console/organization/invitations'],
];

const MEMBERS_MANAGE_ROUTES: readonly ConsoleRouteTuple[] = [
  ['console_organization_invitations_create', 'POST', '/console/organization/invitations'],
  [
    'console_organization_invitations_resend',
    'POST',
    '/console/organization/invitations/:invitationId/resend',
  ],
  [
    'console_organization_invitations_revoke',
    'DELETE',
    '/console/organization/invitations/:invitationId',
  ],
  [
    'console_organization_membership_suspend',
    'POST',
    '/console/organization/memberships/:membershipId/suspend',
  ],
  [
    'console_organization_membership_reactivate',
    'POST',
    '/console/organization/memberships/:membershipId/reactivate',
  ],
  [
    'console_organization_membership_remove',
    'DELETE',
    '/console/organization/memberships/:membershipId',
  ],
];

const PROJECTS_MANAGE_ROUTES: readonly ConsoleRouteTuple[] = [
  ['console_account_organizations_update', 'PATCH', '/console/account/organizations/:orgId'],
  ['console_onboarding_project_create', 'POST', '/console/onboarding/project'],
  ['console_projects_create', 'POST', '/console/projects'],
  ['console_projects_update', 'PATCH', '/console/projects/:id'],
  ['console_projects_archive', 'POST', '/console/projects/:id/archive'],
  ['console_services_enable', 'POST', '/console/projects/:projectId/services/:serviceId/enable'],
  ['console_services_disable', 'POST', '/console/projects/:projectId/services/:serviceId/disable'],
  ['console_services_archive', 'POST', '/console/projects/:projectId/services/:serviceId/archive'],
  [
    'console_organization_project_member_access_set',
    'PUT',
    '/console/organization/projects/:projectId/members/:membershipId',
  ],
  [
    'console_organization_project_member_access_remove',
    'DELETE',
    '/console/organization/projects/:projectId/members/:membershipId',
  ],
];

const PROJECT_VIEW_ROUTES: readonly ConsoleRouteTuple[] = [
  ['console_audit_events_list', 'GET', '/console/audit/events'],
  ['console_audit_activity_get', 'GET', '/console/audit/activity'],
  ['console_audit_evidence_list', 'GET', '/console/audit/evidence'],
  ['console_audit_exports_list', 'GET', '/console/audit/exports'],
  ['console_audit_exports_get', 'GET', '/console/audit/exports/:id'],
  ['console_isolation_status_get', 'GET', '/console/isolation/status'],
  ['console_observability_summary_get', 'GET', '/console/observability/summary'],
  ['console_observability_events_list', 'GET', '/console/observability/events'],
  ['console_observability_timeseries_get', 'GET', '/console/observability/timeseries'],
  ['console_observability_services_list', 'GET', '/console/observability/services'],
];

const PROJECT_LIST_ROUTES: readonly ConsoleRouteTuple[] = [
  ['console_projects_list', 'GET', '/console/projects'],
  ['console_services_list', 'GET', '/console/projects/:projectId/services'],
];

const PROJECT_EDIT_ROUTES: readonly ConsoleRouteTuple[] = [
  ['console_audit_exports_create', 'POST', '/console/audit/exports'],
];

const BILLING_VIEW_ROUTES: readonly ConsoleRouteTuple[] = [
  ['console_billing_overview_get', 'GET', '/console/billing/overview'],
  ['console_billing_usage_charges_get', 'GET', '/console/billing/usage/charges'],
  ['console_billing_account_activity_get', 'GET', '/console/billing/account/activity'],
  ['console_billing_invoices_list', 'GET', '/console/billing/invoices'],
  ['console_billing_invoices_get', 'GET', '/console/billing/invoices/:id'],
  ['console_billing_invoices_pdf_get', 'GET', '/console/billing/invoices/:id/pdf'],
  ['console_billing_invoices_activity_get', 'GET', '/console/billing/invoices/:id/activity'],
  ['console_billing_invoices_line_items_get', 'GET', '/console/billing/invoices/:id/line-items'],
  ['console_billing_refunds_list', 'GET', '/console/billing/refunds'],
  ['console_billing_payment_account_get', 'GET', '/console/billing/payment-account'],
  ['console_billing_plan_get', 'GET', '/console/billing/plan'],
];

const BILLING_MANAGE_ROUTES: readonly ConsoleRouteTuple[] = [
  [
    'console_billing_stripe_checkout_session_create',
    'POST',
    '/console/billing/stripe/checkout-session',
  ],
  [
    'console_billing_stripe_checkout_session_reconcile',
    'POST',
    '/console/billing/stripe/checkout-session/reconcile',
  ],
  ['console_billing_card_setup_create', 'POST', '/console/billing/card-setup'],
  ['console_billing_card_setup_reconcile', 'POST', '/console/billing/card-setup/reconcile'],
  ['console_billing_plan_free', 'POST', '/console/billing/plan/free'],
  ['console_billing_payment_reconcile', 'POST', '/console/billing/payment-account/reconcile'],
  ['console_billing_plan_start', 'POST', '/console/billing/plan/start'],
];

const PLATFORM_SUPPORT_ROUTES: readonly ConsoleRouteTuple[] = [
  ['console_platform_billing_credit_limit', 'POST', '/console/platform/billing/credit-limit'],
  ['console_onboarding_telemetry_get', 'GET', '/console/onboarding/telemetry'],
  ['console_platform_billing_search_get', 'GET', '/console/platform/billing/search'],
  ['console_platform_billing_account_get', 'GET', '/console/platform/billing/account'],
  ['console_billing_invoices_generate', 'POST', '/console/billing/invoices/generate'],
  [
    'console_billing_adjustments_support_credit',
    'POST',
    '/console/billing/adjustments/support-credit',
  ],
  ['console_billing_adjustments_admin_debit', 'POST', '/console/billing/adjustments/admin-debit'],
  [
    'console_platform_billing_adjustments_support_credit',
    'POST',
    '/console/platform/billing/adjustments/support-credit',
  ],
  [
    'console_platform_billing_adjustments_admin_debit',
    'POST',
    '/console/platform/billing/adjustments/admin-debit',
  ],
  ['console_platform_billing_refunds_create', 'POST', '/console/platform/billing/refunds'],
  [
    'console_platform_billing_refunds_reconcile',
    'POST',
    '/console/platform/billing/refunds/reconcile',
  ],
];

function routeSummary(id: string): string {
  return id
    .replace(/^console_/u, '')
    .split('_')
    .join(' ');
}

function appendRoutes(
  output: ConsoleRouteDefinition[],
  requirement: ConsoleRouteRequirement,
  tuples: readonly ConsoleRouteTuple[],
): void {
  for (const [id, method, path] of tuples) {
    output.push(
      Object.freeze({
        id,
        surface: 'console',
        method,
        path,
        auth: Object.freeze({ plane: 'console', requirement }),
        metering: Object.freeze({ kind: 'none' }),
        summary: routeSummary(id),
      }),
    );
  }
}

export function defineConsoleRoutes(
  requirement: ConsoleRouteRequirement,
  tuples: readonly ConsoleRouteTuple[],
): readonly ConsoleRouteDefinition[] {
  const definitions: ConsoleRouteDefinition[] = [];
  appendRoutes(definitions, requirement, tuples);
  return Object.freeze(definitions);
}

export function createConsoleRouteDefinitions(): readonly ConsoleRouteDefinition[] {
  const definitions: ConsoleRouteDefinition[] = [];
  appendRoutes(definitions, 'authenticated', AUTHENTICATED_ROUTES);
  appendRoutes(definitions, 'owner', OWNER_ROUTES);
  appendRoutes(definitions, 'members.read', MEMBERS_READ_ROUTES);
  appendRoutes(definitions, 'members.manage', MEMBERS_MANAGE_ROUTES);
  appendRoutes(definitions, 'projects.manage', PROJECTS_MANAGE_ROUTES);
  appendRoutes(definitions, 'projects.list', PROJECT_LIST_ROUTES);
  appendRoutes(definitions, 'project.view', PROJECT_VIEW_ROUTES);
  appendRoutes(definitions, 'project.edit', PROJECT_EDIT_ROUTES);
  appendRoutes(definitions, 'billing.view', BILLING_VIEW_ROUTES);
  appendRoutes(definitions, 'billing.manage', BILLING_MANAGE_ROUTES);
  appendRoutes(definitions, 'platform.support', PLATFORM_SUPPORT_ROUTES);
  return Object.freeze(definitions);
}

function matchesPathPattern(pattern: string, pathname: string): boolean {
  const patternSegments = pattern.split('/').filter(Boolean);
  const pathnameSegments = pathname.split('/').filter(Boolean);
  if (patternSegments.length !== pathnameSegments.length) return false;
  for (let index = 0; index < patternSegments.length; index += 1) {
    const patternSegment = patternSegments[index];
    const pathnameSegment = pathnameSegments[index];
    if (!patternSegment || !pathnameSegment) return false;
    if (!patternSegment.startsWith(':') && patternSegment !== pathnameSegment) return false;
  }
  return true;
}

export function findConsoleRouteDefinitionForRequest(
  definitions: readonly ConsoleRouteDefinition[],
  method: string,
  pathname: string,
): ConsoleRouteDefinition | null {
  const normalizedMethod = method.trim().toUpperCase();
  const normalizedPathname = pathname.trim();
  for (const definition of definitions) {
    if (definition.method !== normalizedMethod) continue;
    if (matchesPathPattern(definition.path, normalizedPathname)) return definition;
  }
  return null;
}

/**
 * Returns whether a route needs server-issued fresh step-up evidence.
 *
 * Session claims cannot prove step-up, so the route policy grants the coarse
 * access and the handler must additionally verify the evidence. This predicate
 * is what makes that obligation visible and testable.
 */
export function consoleRouteRequiresFreshStepUpV1(route: ConsoleRouteDefinition): boolean {
  return (
    route.auth.requirement === 'owner.step_up' ||
    route.auth.requirement === 'projects.manage.step_up'
  );
}

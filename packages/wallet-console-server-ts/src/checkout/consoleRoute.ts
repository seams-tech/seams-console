import type { ConsoleAuditService } from '@seams-internal/console-server/audit/service';
import type { ConsoleAuthAdapter } from '@seams-internal/console-server/router/consoleAuth';
import {
  consoleRouteRequiresFreshStepUpV1,
  findConsoleRouteDefinitionForRequest,
} from '@seams-internal/console-server/router/consoleRouteDefinitions';
import { authorizeConsoleRouteRequest } from '@seams-internal/console-server/router/consoleRoutePolicy';
import { headersToRecord, isPlainObject } from '@seams/host/cloud-host';
import type { ConsoleWalletEnvironmentService } from '../environments/service';
import { authenticateWalletConsoleRequest } from '../router/walletConsoleAuth';
import { createWalletConsoleBaseRouteDefinitions } from '../router/walletConsoleRouteDefinitions';
import {
  verifyFreshStepUpForRequestV1,
  type TenantRootStepUpReaderV1,
} from '../tenantRootSecurity/routeGuard';
import type { CheckoutOperatorAnswer, CheckoutOperatorClient } from './operatorClient';

const CHECKOUT_CONSOLE_PATH = '/console/checkout';
const MAX_BODY_BYTES = 64 * 1024;
/** A part of a checkout path. No other form goes into the URL of the service. */
const SEGMENT = /^[A-Za-z0-9_-]{1,128}$/;
const QUERY = ['before', 'needsReview'] as const;

export interface CheckoutConsoleRouteDependencies {
  readonly auth: ConsoleAuthAdapter;
  readonly walletEnvironments: ConsoleWalletEnvironmentService;
  // Required, not optional: a route that cannot read step-up must refuse the calls that need it.
  readonly stepUp: TenantRootStepUpReaderV1;
  readonly audit: ConsoleAuditService;
  /** Null when this deployment has no checkout service. */
  readonly checkout: CheckoutOperatorClient | null;
  readonly now?: () => number;
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      // An answer can hold a customer's address or the event secret.
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

function failure(status: number, code: string, message: string): Response {
  return json({ ok: false, code, message }, status);
}

/** What one change is in the audit log. No entry holds a key, a secret or an address. */
type CheckoutAuditEntry = {
  readonly action: string;
  readonly summary: string;
  readonly metadata: Record<string, unknown>;
};

/** The refund that a request names, with what the answer says about it. */
function namedRefund(body: unknown, value: unknown): Record<string, unknown> {
  const reference =
    isPlainObject(body) && typeof body.reference === 'string' ? body.reference : null;
  const refunds = isPlainObject(value) && Array.isArray(value.refunds) ? value.refunds : [];
  const made = refunds.find((refund) => isPlainObject(refund) && refund.reference === reference);
  return { reference, refundId: made?.id ?? null, refundState: made?.state ?? null };
}

function auditEntry(
  segments: readonly string[],
  body: unknown,
  value: unknown,
): CheckoutAuditEntry {
  const [area, id, action] = segments;
  if (!area) return { action: 'checkout.configure', summary: 'Changed the checkout', metadata: {} };
  if (area === 'event-secret') {
    return {
      action: 'checkout.event_secret.replace',
      summary: 'Replaced the event secret of the checkout',
      metadata: {},
    };
  }
  if (area === 'rails') {
    return {
      action: 'checkout.rail.connect',
      summary: `Connected the ${id} account`,
      metadata: { rail: id },
    };
  }
  if (area === 'wallet-domains') {
    return {
      action: 'checkout.wallet_domain.register',
      summary: 'Registered a domain for Apple Pay',
      metadata: {},
    };
  }
  const refund = namedRefund(body, value);
  if (action === 'refunds') {
    // The same refund again reads its result. Its entries have the same reference.
    return {
      action: 'checkout.order.refund',
      summary: `Asked for a refund of the order ${id}`,
      metadata: { orderId: id, ...refund },
    };
  }
  if (action === 'provider-refunds') {
    const providerRefundId =
      isPlainObject(body) && typeof body.providerRefundId === 'string'
        ? body.providerRefundId.trim()
        : null;
    const named = namedRefund({ reference: `provider:${providerRefundId}` }, value);
    return {
      action: 'checkout.order.provider_refund',
      summary: `Recorded a refund that the provider made for the order ${id}`,
      metadata: { orderId: id, providerRefundId, ...named },
    };
  }
  if (action === 'refund-result') {
    return {
      action: 'checkout.order.refund_result',
      summary: `Decided the result of a refund of the order ${id}`,
      metadata: { orderId: id, ...refund },
    };
  }
  return {
    action: 'checkout.order.review',
    summary: `Ended the review of the order ${id}`,
    metadata: { orderId: id },
  };
}

function answerResponse(answer: CheckoutOperatorAnswer): Response {
  switch (answer.kind) {
    case 'done':
      return json({ ok: true, checkout: answer.value }, 200);
    case 'refused':
      // A 401 is a fault of this deployment's credential, and not of the Console session.
      if (answer.status === 401) {
        return failure(502, 'checkout_unavailable', 'The checkout service refused the Console');
      }
      return failure(answer.status, answer.code, answer.message);
    case 'no_answer':
      return failure(502, 'checkout_unavailable', 'The checkout service gave no answer');
  }
}

function listQuery(params: URLSearchParams): URLSearchParams {
  const query = new URLSearchParams();
  for (const name of QUERY) {
    const value = params.get(name);
    if (value) query.set(name, value);
  }
  return query;
}

async function readBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new Error('The body is too large');
  return text ? JSON.parse(text) : {};
}

/**
 * The Console's checkout routes. The Console decides who can call: the route table gives the
 * requirement, and the selected environment must belong to a project of the organization. The
 * call then goes to the checkout service with the operator's credential, which reaches each
 * project of the service, so no part of the request can name another one.
 */
export function createCheckoutConsoleRoute(
  dependencies: CheckoutConsoleRouteDependencies,
): (request: Request) => Promise<Response | null> {
  const definitions = createWalletConsoleBaseRouteDefinitions();
  return async (request) => {
    const url = new URL(request.url);
    const { pathname } = url;
    if (pathname !== CHECKOUT_CONSOLE_PATH && !pathname.startsWith(`${CHECKOUT_CONSOLE_PATH}/`)) {
      return null;
    }
    const auth = await authenticateWalletConsoleRequest(
      headersToRecord(request.headers),
      dependencies.auth,
    );
    if (!auth.ok) return failure(auth.status, auth.code, auth.message);
    const { claims } = auth;
    const route = findConsoleRouteDefinitionForRequest(definitions, request.method, pathname);
    if (!route) return failure(404, 'not_found', 'No such checkout route');
    const authorization = authorizeConsoleRouteRequest({
      claims,
      definitions,
      method: request.method,
      pathname,
      ...(claims.projectId ? { projectId: claims.projectId } : {}),
    });
    if (!authorization.ok) return json(authorization.body, authorization.status);
    if (consoleRouteRequiresFreshStepUpV1(route)) {
      const stepUp = await verifyFreshStepUpForRequestV1({
        stepUp: dependencies.stepUp,
        request,
        claims,
        nowMs: (dependencies.now ?? Date.now)(),
      });
      if (!stepUp.ok) return failure(403, 'step_up_required', 'Fresh step-up is required');
    }
    const { projectId, environmentId } = claims;
    if (!projectId || !environmentId) {
      return failure(409, 'environment_required', 'Select a project and an environment');
    }
    const environments = await dependencies.walletEnvironments.listEnvironments(
      { orgId: claims.orgId, actorUserId: claims.userId },
      { projectId, status: 'ACTIVE' },
    );
    if (
      !environments.some((entry) => entry.id === environmentId && entry.projectId === projectId)
    ) {
      return failure(404, 'invalid_environment', 'Wallet environment was not found');
    }
    if (!dependencies.checkout) {
      return failure(501, 'checkout_not_configured', 'This deployment has no checkout service');
    }

    const segments = pathname.slice(CHECKOUT_CONSOLE_PATH.length).split('/').filter(Boolean);
    if (!segments.every((segment) => SEGMENT.test(segment))) {
      return failure(404, 'not_found', 'No such checkout route');
    }
    const changes = request.method !== 'GET';
    let body: unknown;
    try {
      body = changes ? await readBody(request) : undefined;
    } catch {
      return failure(400, 'invalid_request', 'The body is not valid');
    }
    const answer = await dependencies.checkout.call({
      method: request.method as 'GET' | 'POST' | 'PUT',
      projectId: environmentId,
      segments,
      query: listQuery(url.searchParams),
      body,
    });
    if (changes) {
      const entry = auditEntry(segments, body, answer.kind === 'done' ? answer.value : null);
      await dependencies.audit.appendEvent(
        { orgId: claims.orgId, actorUserId: claims.userId },
        {
          category: 'SETTINGS',
          action: entry.action,
          // With no answer, the change can be made or not made.
          outcome:
            answer.kind === 'done' ? 'SUCCESS' : answer.kind === 'refused' ? 'FAILURE' : 'PENDING',
          summary: entry.summary,
          projectId,
          environmentId,
          metadata: entry.metadata,
        },
      );
    }
    return answerResponse(answer);
  };
}

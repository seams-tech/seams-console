import { isPlainObject } from '@seams/host/cloud-host';

const REQUEST_TIMEOUT_MS = 30_000;
const MIN_TOKEN_LENGTH = 32;

/** The answer of the checkout service to one operator call. */
export type CheckoutOperatorAnswer =
  | { readonly kind: 'done'; readonly value: unknown }
  | {
      readonly kind: 'refused';
      readonly status: number;
      readonly code: string;
      readonly message: string;
    }
  /** The service gave no answer, so the caller does not know if it made the change. */
  | { readonly kind: 'no_answer' };

export type CheckoutOperatorCall = {
  readonly method: 'GET' | 'POST' | 'PUT';
  /** The environment ID. The checkout service names it the project. */
  readonly projectId: string;
  readonly segments: readonly string[];
  readonly query?: URLSearchParams;
  readonly body?: unknown;
};

export type CheckoutOperatorClient = {
  call(call: CheckoutOperatorCall): Promise<CheckoutOperatorAnswer>;
};

type CheckoutOperatorConfig = {
  /** The origin of the checkout service. */
  readonly origin: string;
  /** The operator's credential for the project routes. It never goes to a browser or a log. */
  readonly token: string;
};

class CheckoutOperatorConfigError extends Error {}

export interface CheckoutOperatorEnv {
  readonly CHECKOUT_SERVICE_ORIGIN?: string;
  readonly CHECKOUT_OPERATOR_TOKEN?: string;
}

/** The client of the deployment's checkout service, or null for a deployment that has none. */
export function checkoutOperatorClient(env: CheckoutOperatorEnv): CheckoutOperatorClient | null {
  const origin = env.CHECKOUT_SERVICE_ORIGIN?.trim() ?? '';
  const token = env.CHECKOUT_OPERATOR_TOKEN?.trim() ?? '';
  if (!origin && !token) return null;
  if (!origin || !token) {
    throw new CheckoutOperatorConfigError(
      'CHECKOUT_SERVICE_ORIGIN and CHECKOUT_OPERATOR_TOKEN are set together',
    );
  }
  const url = new URL(origin);
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new CheckoutOperatorConfigError('CHECKOUT_SERVICE_ORIGIN must use https');
  }
  if (token.length < MIN_TOKEN_LENGTH) {
    throw new CheckoutOperatorConfigError('CHECKOUT_OPERATOR_TOKEN is too short');
  }
  return createCheckoutOperatorClient({ origin: url.origin, token });
}

function readError(body: unknown): { readonly code: string; readonly message: string } {
  const error = isPlainObject(body) && isPlainObject(body.error) ? body.error : {};
  return {
    code: typeof error.code === 'string' ? error.code : 'checkout_error',
    message: typeof error.message === 'string' ? error.message : 'The checkout refused the request',
  };
}

function createCheckoutOperatorClient(config: CheckoutOperatorConfig): CheckoutOperatorClient {
  return {
    async call({ method, projectId, segments, query, body }) {
      const path = ['checkout', 'projects', projectId, ...segments]
        .map((segment) => encodeURIComponent(segment))
        .join('/');
      const search = query && query.size > 0 ? `?${query}` : '';
      let response: Response;
      let answer: unknown;
      try {
        response = await fetch(`${config.origin}/${path}${search}`, {
          method,
          headers: {
            authorization: `Bearer ${config.token}`,
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          // A redirect would carry the credential to another place. The runtime has no `error`.
          redirect: 'manual',
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        answer = await response.json();
      } catch {
        // The cause can hold the request with the provider's keys, so it is not kept.
        return { kind: 'no_answer' };
      }
      if (response.ok) return { kind: 'done', value: answer };
      if (response.status < 400 || response.status >= 500) return { kind: 'no_answer' };
      return { kind: 'refused', status: response.status, ...readError(answer) };
    },
  };
}

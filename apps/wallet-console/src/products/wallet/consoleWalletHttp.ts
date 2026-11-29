import { fetchConsoleEndpoint, requireConsoleBaseUrl } from '@core/dashboard/consoleHttp';
import { readPersistedDashboardSelectedContext } from '@core/dashboard/useDashboardUiPreferences';

/** The project and environment that a request names. */
export type WalletRequestScope = { readonly projectId: string; readonly environmentId: string };

/** The selection that the dashboard stored last. Each tab stores it, so another tab can change it. */
function storedScope(): WalletRequestScope {
  const selected = readPersistedDashboardSelectedContext();
  return {
    projectId: selected.project?.trim() ?? '',
    environmentId: selected.environment?.trim() ?? '',
  };
}

function walletHeaders(json: boolean, { projectId, environmentId }: WalletRequestScope): Headers {
  const headers = new Headers({ Accept: 'application/json' });
  if (json) headers.set('Content-Type', 'application/json');
  if (projectId && environmentId) {
    headers.set('X-Console-Project-Id', projectId);
    headers.set('X-Console-Environment-Id', environmentId);
  }
  return headers;
}

export function buildWalletAcceptHeaders(): HeadersInit {
  return walletHeaders(false, storedScope());
}

export function buildWalletJsonHeaders(): HeadersInit {
  return walletHeaders(true, storedScope());
}

type WalletConsoleRequest = {
  readonly method: 'GET' | 'POST' | 'PUT';
  readonly path: string;
  readonly body?: unknown;
  /** Names the request in the message of a network fault. */
  readonly operation: string;
  /** The environment of the page that sends the request. Without it, the stored selection. */
  readonly scope?: WalletRequestScope;
};

/** One request of the selected environment, with the Console session. */
export async function fetchWalletConsole({
  method,
  path,
  body,
  operation,
  scope = storedScope(),
}: WalletConsoleRequest): Promise<Response> {
  const baseUrl = requireConsoleBaseUrl();
  return fetchConsoleEndpoint(
    `${baseUrl}${path}`,
    {
      method,
      headers: walletHeaders(body !== undefined, scope),
      credentials: 'include',
      cache: 'no-store',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    { baseUrl, path, operation },
  );
}

export function isResponseObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

import { fetchConsoleEndpoint, requireConsoleBaseUrl } from '@core/dashboard/consoleHttp';
import { readPersistedDashboardSelectedContext } from '@core/dashboard/useDashboardUiPreferences';

type WalletRequestSelection =
  | { kind: 'selected'; projectId: string; environmentId: string }
  | { kind: 'unselected'; projectId?: never; environmentId?: never };

function readWalletRequestSelection(): WalletRequestSelection {
  const selected = readPersistedDashboardSelectedContext();
  const projectId = selected.project?.trim() ?? '';
  const environmentId = selected.environment?.trim() ?? '';
  if (!projectId || !environmentId) return { kind: 'unselected' };
  return { kind: 'selected', projectId, environmentId };
}

export function buildWalletAcceptHeaders(): HeadersInit {
  const headers = new Headers({ Accept: 'application/json' });
  const selection = readWalletRequestSelection();
  if (selection.kind === 'selected') {
    headers.set('X-Console-Project-Id', selection.projectId);
    headers.set('X-Console-Environment-Id', selection.environmentId);
  }
  return headers;
}

export function buildWalletJsonHeaders(): HeadersInit {
  const headers = new Headers(buildWalletAcceptHeaders());
  headers.set('Content-Type', 'application/json');
  return headers;
}

type WalletConsoleRequest = {
  readonly method: 'GET' | 'POST' | 'PUT';
  readonly path: string;
  readonly body?: unknown;
  /** Names the request in the message of a network fault. */
  readonly operation: string;
};

/** One request of the selected environment, with the Console session. */
export async function fetchWalletConsole({
  method,
  path,
  body,
  operation,
}: WalletConsoleRequest): Promise<Response> {
  const baseUrl = requireConsoleBaseUrl();
  return fetchConsoleEndpoint(
    `${baseUrl}${path}`,
    {
      method,
      headers: body === undefined ? buildWalletAcceptHeaders() : buildWalletJsonHeaders(),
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

import React from 'react';
import { fetchConsoleEndpoint, requireConsoleBaseUrl } from '@core/dashboard/consoleHttp';
import { useDashboardSelectedContext } from '@core/dashboard/selectedContext';

/**
 * The project and environment that a request names. The Console serves the request from the lane
 * of that environment, and checks the member's access to that project.
 */
export type WalletRequestScope = { readonly projectId: string; readonly environmentId: string };

/**
 * The scope of the page. The dashboard stores its selection for all tabs, so another tab can
 * change the stored one; the page keeps its own, and the dashboard mounts it again on a change.
 */
export function useWalletRequestScope(): WalletRequestScope {
  const { project, environment } = useDashboardSelectedContext();
  return React.useMemo(
    () => ({ projectId: project, environmentId: environment }),
    [project, environment],
  );
}

function walletHeaders(json: boolean, scope: WalletRequestScope): Headers {
  const headers = new Headers({ Accept: 'application/json' });
  if (json) headers.set('Content-Type', 'application/json');
  const projectId = scope.projectId.trim();
  const environmentId = scope.environmentId.trim();
  if (projectId && environmentId) {
    headers.set('X-Console-Project-Id', projectId);
    headers.set('X-Console-Environment-Id', environmentId);
  }
  return headers;
}

type WalletConsoleRequest = {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly path: string;
  readonly body?: unknown;
  /** Names the request in the message of a network fault. */
  readonly operation: string;
  readonly scope: WalletRequestScope;
  readonly signal?: AbortSignal;
};

/** One Wallet request with the Console session, for the environment of its scope. */
export async function fetchWalletConsole({
  method,
  path,
  body,
  operation,
  scope,
  signal,
}: WalletConsoleRequest): Promise<Response> {
  const baseUrl = requireConsoleBaseUrl();
  return fetchConsoleEndpoint(
    `${baseUrl}${path}`,
    {
      method,
      headers: walletHeaders(body !== undefined, scope),
      credentials: 'include',
      cache: 'no-store',
      ...(signal ? { signal } : {}),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    { baseUrl, path, operation },
  );
}

export function isResponseObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

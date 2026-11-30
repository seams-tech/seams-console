import { verifyConsoleStepUp } from '../consoleStepUp';
import { fetchWalletConsole, type WalletRequestScope } from '../consoleWalletHttp';

/* The requests of the CLI approval dialogs: the enrollment, the backup and the restore. Each
   names the environment of the page that shows the request. */

/** Reads one CLI request. */
export function readCliApproval(
  scope: WalletRequestScope,
  path: string,
  id: string,
): Promise<Response> {
  return fetchWalletConsole({
    method: 'GET',
    path: `${path}/request?id=${encodeURIComponent(id)}`,
    operation: 'CLI approval request',
    scope,
  });
}

/** Approves or denies one CLI request after a fresh passkey verification. */
export async function decideCliApproval(
  scope: WalletRequestScope,
  path: string,
  action: 'approve' | 'deny',
  id: string,
): Promise<Response> {
  await verifyConsoleStepUp(scope);
  return fetchWalletConsole({
    method: 'POST',
    path: `${path}/${action}`,
    body: { id },
    operation: 'CLI approval decision',
    scope,
  });
}

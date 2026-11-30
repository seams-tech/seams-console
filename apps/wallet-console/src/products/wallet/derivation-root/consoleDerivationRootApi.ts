import { recoveryBackupConflictMessage } from './derivationRootPresentation';
import { consoleErrorMessage, parseConsoleJson } from '@core/dashboard/consoleHttp';
import { sendWithConsoleStepUp } from '../consoleStepUp';
import {
  fetchWalletConsole,
  isResponseObject,
  type WalletRequestScope,
} from '../consoleWalletHttp';
import type {
  TenantRootRecoveryBackupV1,
  TenantRootRecoveryGovernanceV1,
  TenantRootSecurityStatusV1,
} from '@seams-internal/wallet-console-shared/tenant-root';

/**
 * Console client for the Derivation root security page.
 *
 * The page renders the server's exact state branches; it never derives its own
 * booleans from them, so nothing here flattens the response. A custody
 * mutation is an idempotent operation: the caller chooses the key, repeats it
 * to retry, and may be told to wait for a second owner rather than given a
 * result.
 */

const STATUS_PATH = '/console/tenant-root/security/status';
const ROTATION_PATH = '/console/tenant-root/refresh';
const ROTATION_STATUS_PATH = '/console/tenant-root/security/rotation';
const GOVERNANCE_PATH = '/console/tenant-root/security/governance';
const BACKUP_PATH = '/console/tenant-root/security/backup';
const ROLE_PACKAGE_PATH = '/console/tenant-root/security/backup/package';
const MANIFEST_PATH = '/console/tenant-root/security/manifest';

type StatusResponse = {
  readonly ok?: boolean;
  readonly status?: TenantRootSecurityStatusV1;
};

export type DashboardRotationOutcome =
  | {
      readonly kind: 'complete';
      readonly operationId: string;
      readonly receiptDigest: string;
      readonly message?: never;
    }
  | {
      readonly kind: 'retryable';
      readonly operationId: string;
      readonly message: string;
      readonly receiptDigest?: never;
    }
  | {
      readonly kind: 'refused';
      readonly operationId: string;
      readonly message: string;
      readonly receiptDigest?: never;
    };

async function rotationPost(
  scope: WalletRequestScope,
  path: string,
  body: unknown,
): Promise<Response> {
  return fetchWalletConsole({
    method: 'POST',
    path,
    body,
    operation: 'Operational share rotation',
    scope,
  });
}

function rotationOutcome(body: unknown, operationId: string): DashboardRotationOutcome {
  if (!isResponseObject(body))
    throw new Error('The rotation outcome is unknown. Retry the same operation.');
  if (
    body.ok === true &&
    body.status === 'ACTIVE' &&
    typeof body.activationReceiptDigestB64u === 'string'
  ) {
    return { kind: 'complete', operationId, receiptDigest: body.activationReceiptDigestB64u };
  }
  if (body.code === 'dispatch_uncertain' || body.code === 'tenant_root_refresh_in_progress') {
    return {
      kind: 'retryable',
      operationId,
      message:
        body.code === 'dispatch_uncertain'
          ? 'The rotation outcome is unknown. Retry to resume this operation.'
          : 'Another rotation holds the lock. Retry this operation after it finishes.',
    };
  }
  if (body.code === 'tenant_root_refresh_throttled' && typeof body.retryAtMs === 'number') {
    return {
      kind: 'refused',
      operationId,
      message: `You can rotate shares again after ${new Date(body.retryAtMs).toLocaleString()}.`,
    };
  }
  return {
    kind: 'refused',
    operationId,
    message:
      typeof body.message === 'string'
        ? body.message
        : 'Rotation was refused. Start a new request.',
  };
}

export async function readOperationalShareRotation(
  scope: WalletRequestScope,
  operationId: string,
): Promise<DashboardRotationOutcome> {
  const response = await fetchWalletConsole({
    method: 'GET',
    path: `${ROTATION_STATUS_PATH}?operationId=${encodeURIComponent(operationId)}`,
    operation: 'Rotation status',
    scope,
  });
  const body: unknown = await parseConsoleJson(response);
  if (!response.ok || !isResponseObject(body) || body.ok !== true)
    throw new Error('Could not read rotation progress. Retry to resume.');
  if (body.operation === null)
    return {
      kind: 'retryable',
      operationId,
      message: 'This rotation has not been recorded. Retry to submit it.',
    };
  const operation = body.operation;
  if (!isResponseObject(operation)) throw new Error('Could not read rotation progress.');
  if (operation.status === 'accepted')
    return rotationOutcome(operation.acceptedResult, operationId);
  if (operation.status === 'failed' || operation.status === 'authorization_expired') {
    return {
      kind: 'refused',
      operationId,
      message: `Rotation ended: ${String(operation.failureCode ?? operation.status)}. Start a new request.`,
    };
  }
  if (operation.status === 'pending')
    return {
      kind: 'retryable',
      operationId,
      message: 'Rotation is pending. Retry to resume this operation.',
    };
  throw new Error('The server returned an unknown rotation state.');
}

/** Reads the derivation-root security state for the selected environment. */
export type DashboardDerivationRootStatus =
  | {
      readonly kind: 'active';
      readonly status: TenantRootSecurityStatusV1;
      readonly recoveryDownloadAccess: { readonly deriverA: boolean; readonly deriverB: boolean };
      readonly recoveryEnrollment: 'pending' | 'ready_to_commit' | 'committed';
    }
  | { readonly kind: 'not_provisioned'; readonly status?: never };

export async function readDerivationRootSecurityStatus(
  scope: WalletRequestScope,
): Promise<DashboardDerivationRootStatus> {
  const response = await fetchWalletConsole({
    method: 'GET',
    path: STATUS_PATH,
    operation: 'Derivation root status request',
    scope,
  });
  const raw: unknown = await parseConsoleJson(response);
  if (response.status === 404 && isResponseObject(raw) && raw.code === 'tenant_root_not_active') {
    return { kind: 'not_provisioned' };
  }
  const body = raw as StatusResponse | null;
  if (!response.ok || body?.ok !== true || !body.status) {
    throw new Error(consoleErrorMessage(response, body, 'Derivation root status request failed'));
  }
  if (
    !isResponseObject(raw) ||
    (raw.recoveryEnrollment !== 'pending' &&
      raw.recoveryEnrollment !== 'ready_to_commit' &&
      raw.recoveryEnrollment !== 'committed')
  )
    throw new Error(
      'Recovery enrollment status is unavailable. Refresh after deployment completes.',
    );
  const access = raw.recoveryDownloadAccess;
  if (
    !isResponseObject(access) ||
    typeof access.deriverA !== 'boolean' ||
    typeof access.deriverB !== 'boolean'
  ) {
    throw new Error('Recovery download access is unavailable. Refresh and try again.');
  }
  return {
    kind: 'active',
    status: body.status,
    recoveryEnrollment: raw.recoveryEnrollment,
    recoveryDownloadAccess: { deriverA: access.deriverA, deriverB: access.deriverB },
  };
}

/** Submits or resumes one operation, verifying the console passkey when required. */
export async function startOperationalShareRotation(
  scope: WalletRequestScope,
  input: { readonly operationId: string },
): Promise<DashboardRotationOutcome> {
  const { response, body } = await sendWithConsoleStepUp(scope, () =>
    rotationPost(scope, ROTATION_PATH, { operationId: input.operationId }),
  );
  if (response.status >= 500 && !(isResponseObject(body) && body.code === 'dispatch_uncertain')) {
    throw new Error('The rotation outcome is unknown. Retry to resume this operation.');
  }
  return rotationOutcome(body, input.operationId);
}

/**
 * What the tenant chooses for recovery governance.
 *
 * Who chose it and when are the server's to record from the authenticated
 * session and its own clock; the browser never asserts an owner identity.
 */
export type DashboardRecoveryGovernanceChoice =
  | { readonly kind: 'single_owner_v1'; readonly acknowledgeWarning: true }
  | { readonly kind: 'two_person_v1' };

/**
 * How one custody mutation ended.
 *
 * Under two-person governance the first owner's request does not take
 * effect: it is recorded, and the same idempotency key must be presented
 * again after a second owner approves the named operation digest.
 */
export type DashboardCustodyOutcome<T> =
  | {
      readonly kind: 'accepted';
      readonly value: T;
      readonly operationId: string;
      readonly replayed: boolean;
    }
  | {
      readonly kind: 'approval_pending';
      readonly operationDigestB64u: string;
      readonly expiresAt: string;
    };

type CustodyResponse = {
  readonly ok?: boolean;
  readonly code?: string;
  readonly replayed?: boolean;
  readonly operationId?: string;
  readonly result?: unknown;
  readonly operationDigestB64u?: string;
  readonly expiresAt?: string;
};

async function custodyMutation<T>(
  scope: WalletRequestScope,
  input: {
    readonly path: string;
    readonly body: Record<string, unknown>;
    readonly operation: string;
    readonly parseResult: (value: unknown) => T | null;
  },
): Promise<DashboardCustodyOutcome<T>> {
  const { response, body: raw } = await sendWithConsoleStepUp(scope, () =>
    rotationPost(scope, input.path, input.body),
  );
  const body = raw as CustodyResponse | null;
  if (
    response.status === 202 &&
    body?.code === 'approval_required' &&
    typeof body.operationDigestB64u === 'string' &&
    typeof body.expiresAt === 'string'
  ) {
    return {
      kind: 'approval_pending',
      operationDigestB64u: body.operationDigestB64u,
      expiresAt: body.expiresAt,
    };
  }
  if (!response.ok || body?.ok !== true || typeof body.operationId !== 'string') {
    if (input.path === BACKUP_PATH && response.status === 409 && isResponseObject(raw)) {
      const code = typeof raw.failureCode === 'string' ? raw.failureCode : raw.code;
      if (typeof code === 'string') {
        throw new Error(`${recoveryBackupConflictMessage(code)} (409: ${code})`);
      }
    }
    throw new Error(consoleErrorMessage(response, body, `${input.operation} failed`));
  }
  const value = input.parseResult(body.result);
  if (value === null) {
    throw new Error(`${input.operation} returned an unexpected result`);
  }
  return {
    kind: 'accepted',
    value,
    operationId: body.operationId,
    replayed: body.replayed === true,
  };
}

/** Installs one recovery governance branch, or records the request for approval. */
export async function setRecoveryGovernance(
  scope: WalletRequestScope,
  input: {
    readonly choice: DashboardRecoveryGovernanceChoice;
    readonly idempotencyKey: string;
  },
): Promise<DashboardCustodyOutcome<TenantRootRecoveryGovernanceV1>> {
  return await custodyMutation(scope, {
    path: GOVERNANCE_PATH,
    body: { governance: input.choice, idempotencyKey: input.idempotencyKey },
    operation: 'Recovery governance request',
    parseResult: (value) =>
      isResponseObject(value) &&
      (value.kind === 'single_owner_v1' || value.kind === 'two_person_v1')
        ? (value as unknown as TenantRootRecoveryGovernanceV1)
        : null,
  });
}

/** Creates or replaces the recovery backup, or records the request for approval. */
export async function createRecoveryBackup(
  scope: WalletRequestScope,
  input: { readonly idempotencyKey: string },
): Promise<DashboardCustodyOutcome<TenantRootRecoveryBackupV1>> {
  return await custodyMutation(scope, {
    path: BACKUP_PATH,
    body: { idempotencyKey: input.idempotencyKey },
    operation: 'Recovery backup request',
    parseResult: (value) =>
      isResponseObject(value) && typeof value.status === 'string'
        ? (value as unknown as TenantRootRecoveryBackupV1)
        : null,
  });
}

/** One downloaded artifact, still ciphertext to the browser. */
export interface DashboardRecoveryArtifact {
  readonly bytes: Uint8Array;
  readonly contentDigestB64u: string;
  readonly filename: string;
}

function decodeBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/gu, '+').replace(/_/gu, '/');
  const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, '='));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/**
 * Downloads one role package or the manifest.
 *
 * Each call handles one artifact. The browser never receives both role
 * packages in one response, and this deployment records the result as issued
 * rather than durable: only the CLI can say a file reached disk.
 */
async function requestRecoveryArtifact(
  scope: WalletRequestScope,
  artifact: 'deriver_a_package' | 'deriver_b_package' | 'manifest',
): Promise<Response> {
  const operation = 'Recovery artifact download';
  if (artifact === 'manifest') {
    return fetchWalletConsole({ method: 'GET', path: MANIFEST_PATH, operation, scope });
  }
  const role = artifact === 'deriver_a_package' ? 'deriver_a' : 'deriver_b';
  const body = { role };
  return fetchWalletConsole({ method: 'POST', path: ROLE_PACKAGE_PATH, body, operation, scope });
}

export async function downloadRecoveryArtifact(
  scope: WalletRequestScope,
  input: {
    readonly artifact: 'deriver_a_package' | 'deriver_b_package' | 'manifest';
    readonly environmentKey: string;
    readonly recoverySetId: string;
  },
): Promise<DashboardRecoveryArtifact> {
  const isManifest = input.artifact === 'manifest';
  const { response, body } = await sendWithConsoleStepUp(scope, () =>
    requestRecoveryArtifact(scope, input.artifact),
  );
  if (
    !response.ok ||
    !isResponseObject(body) ||
    body.ok !== true ||
    typeof body.artifactB64u !== 'string' ||
    typeof body.contentDigestB64u !== 'string'
  ) {
    throw new Error(consoleErrorMessage(response, body, 'Recovery artifact download failed'));
  }
  if (body.recoverySetId !== input.recoverySetId) {
    throw new Error(
      'The recovery backup changed during download. Refresh backup status and download the ZIP again.',
    );
  }
  const suffix = isManifest
    ? 'manifest.json'
    : `${input.artifact === 'deriver_a_package' ? 'deriver-a' : 'deriver-b'}.backup`;
  return {
    bytes: decodeBase64Url(body.artifactB64u),
    contentDigestB64u: body.contentDigestB64u,
    filename: `seams-${input.environmentKey}-${input.recoverySetId}-${suffix}`,
  };
}

export async function createDerivationRoot(
  scope: WalletRequestScope,
  operationId: string,
): Promise<void> {
  const response = await fetchWalletConsole({
    method: 'POST',
    path: '/console/tenant-root/creation',
    body: { operationId },
    operation: 'Create derivation root',
    scope,
  });
  const body: unknown = await parseConsoleJson(response);
  if (!response.ok || !isResponseObject(body) || body.ok !== true || body.status !== 'ACTIVE') {
    throw new Error(
      consoleErrorMessage(
        response,
        body,
        'Could not confirm creation. Retry to resume the same operation.',
      ),
    );
  }
}

function parseCommittedPair(value: unknown): true | null {
  return isResponseObject(value) &&
    typeof value.deriverAFingerprintB64u === 'string' &&
    typeof value.deriverBFingerprintB64u === 'string'
    ? true
    : null;
}
export async function commitRecoveryKeys(
  scope: WalletRequestScope,
  input: { readonly idempotencyKey: string },
): Promise<DashboardCustodyOutcome<true>> {
  return custodyMutation(scope, {
    path: '/console/tenant-root/security/recipients/commit',
    body: input,
    operation: 'Recovery key commitment',
    parseResult: parseCommittedPair,
  });
}

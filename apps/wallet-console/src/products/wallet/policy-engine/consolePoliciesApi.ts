import {
  listDashboardEnvironments,
  type DashboardConsoleEnvironment,
} from '@core/dashboard/consoleContextApi';
import { consoleErrorMessage, parseConsoleJson } from '@core/dashboard/consoleHttp';
import { ConsoleDecodeError, decodeConsoleEnum } from '@core/dashboard/consoleDecode';
import { fetchWalletConsole, type WalletRequestScope } from '../consoleWalletHttp';

export interface DashboardConsolePolicy {
  id: string;
  orgId: string;
  isSystemDefault: boolean;
  kind: 'TRANSACTION' | 'GAS_SPONSORSHIP';
  name: string;
  description: string | null;
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  version: number;
  rules: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
}

export interface DashboardConsolePolicyVersion {
  policyId: string;
  kind: 'TRANSACTION' | 'GAS_SPONSORSHIP';
  version: number;
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  rules: Record<string, unknown>;
  publishedAt: string | null;
  createdAt: string;
  actorUserId: string;
}

export interface DashboardConsolePolicySimulation {
  policyId: string;
  decision: 'ALLOW' | 'DENY';
  /** The deny code as the server sent it, also a code that this Console does not know. */
  denyReasons: Array<{
    code: string;
    message: string;
  }>;
  evaluatedAt: string;
  policyVersion: number;
  normalizedRequest: {
    action: string;
    chain: string | null;
    amountMinor: number | null;
    contractAddress: string | null;
    functionSelector: string | null;
  };
}

export interface DashboardConsolePolicyAssignment {
  id: string;
  orgId: string;
  scopeType: 'ORG' | 'PROJECT' | 'ENVIRONMENT' | 'WALLET';
  scopeId: string;
  policyId: string;
  createdAt: string;
  updatedAt: string;
}

interface ConsolePoliciesResponse {
  ok?: boolean;
  message?: string;
  policies?: unknown;
}

interface ConsolePolicyVersionsResponse {
  ok?: boolean;
  message?: string;
  versions?: unknown;
}

interface ConsolePolicyResponse {
  ok?: boolean;
  message?: string;
  policy?: unknown;
  removed?: unknown;
}

interface ConsolePolicyPublishResponse {
  ok?: boolean;
  message?: string;
  result?: {
    published?: unknown;
    policy?: unknown;
  };
}

interface ConsolePolicySimulationResponse {
  ok?: boolean;
  message?: string;
  simulation?: unknown;
}

interface ConsolePolicyAssignmentsResponse {
  ok?: boolean;
  message?: string;
  assignments?: unknown;
}

/**
 * Each deny reason as the server sent it. A code that this Console does not
 * know keeps its raw text, so the page still shows why the policy denied the
 * call. A reason without a code is a decode error.
 */
function decodeSimulationDenyReasons(
  raw: unknown,
): DashboardConsolePolicySimulation['denyReasons'] {
  if (!Array.isArray(raw)) throw new ConsoleDecodeError('policy simulation denyReasons', raw);
  return raw.map((entry: unknown) => {
    const row =
      entry && typeof entry === 'object' && !Array.isArray(entry)
        ? (entry as Record<string, unknown>)
        : {};
    const code = typeof row.code === 'string' ? row.code.trim() : '';
    if (!code) throw new ConsoleDecodeError('policy deny reason code', row.code);
    return {
      code,
      message: typeof row.message === 'string' ? row.message.trim() : '',
    };
  });
}

const POLICY_KINDS: readonly DashboardConsolePolicy['kind'][] = ['TRANSACTION', 'GAS_SPONSORSHIP'];

const POLICY_STATUSES: readonly DashboardConsolePolicy['status'][] = [
  'DRAFT',
  'PUBLISHED',
  'ARCHIVED',
];

function decodePolicy(raw: unknown): DashboardConsolePolicy | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const id = String(row.id || '').trim();
  const orgId = String(row.orgId || '').trim();
  if (!id || !orgId) return null;
  const status = decodeConsoleEnum(row.status, POLICY_STATUSES, 'policy status');
  const kind = decodeConsoleEnum(row.kind, POLICY_KINDS, 'policy kind');
  const rulesRaw =
    row.rules && typeof row.rules === 'object' && !Array.isArray(row.rules)
      ? (row.rules as Record<string, unknown>)
      : {};
  return {
    id,
    orgId,
    isSystemDefault: row.isSystemDefault === true,
    kind,
    name: String(row.name || '').trim(),
    description: row.description == null ? null : String(row.description || '').trim() || null,
    status,
    version: Number(row.version || 0),
    rules: rulesRaw,
    createdAt: String(row.createdAt || '').trim(),
    updatedAt: String(row.updatedAt || '').trim(),
    publishedAt: row.publishedAt == null ? null : String(row.publishedAt || '').trim() || null,
  };
}

function decodePolicyVersion(raw: unknown): DashboardConsolePolicyVersion | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const policyId = String(row.policyId || '').trim();
  if (!policyId) return null;
  const status = decodeConsoleEnum(row.status, POLICY_STATUSES, 'policy status');
  const kind = decodeConsoleEnum(row.kind, POLICY_KINDS, 'policy kind');
  const rulesRaw =
    row.rules && typeof row.rules === 'object' && !Array.isArray(row.rules)
      ? (row.rules as Record<string, unknown>)
      : {};
  return {
    policyId,
    kind,
    version: Number(row.version || 0),
    status,
    rules: rulesRaw,
    publishedAt: row.publishedAt == null ? null : String(row.publishedAt || '').trim() || null,
    createdAt: String(row.createdAt || '').trim(),
    actorUserId: String(row.actorUserId || '').trim(),
  };
}

function decodeSimulation(raw: unknown): DashboardConsolePolicySimulation | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const policyId = String(row.policyId || '').trim();
  if (!policyId) return null;
  return {
    policyId,
    decision: decodeConsoleEnum(row.decision, ['ALLOW', 'DENY'], 'policy simulation decision'),
    denyReasons: decodeSimulationDenyReasons(row.denyReasons),
    evaluatedAt: String(row.evaluatedAt || '').trim(),
    policyVersion: Number(row.policyVersion || 0),
    normalizedRequest:
      row.normalizedRequest &&
      typeof row.normalizedRequest === 'object' &&
      !Array.isArray(row.normalizedRequest)
        ? {
            action: String((row.normalizedRequest as Record<string, unknown>).action || '')
              .trim()
              .toLowerCase(),
            chain: (() => {
              const rawChain = (row.normalizedRequest as Record<string, unknown>).chain;
              const value =
                rawChain == null
                  ? ''
                  : String(rawChain || '')
                      .trim()
                      .toLowerCase();
              return value || null;
            })(),
            amountMinor: (() => {
              const rawAmount = (row.normalizedRequest as Record<string, unknown>).amountMinor;
              const value = Number(rawAmount);
              return Number.isFinite(value) ? value : null;
            })(),
            contractAddress: (() => {
              const rawContract = (row.normalizedRequest as Record<string, unknown>)
                .contractAddress;
              const value =
                rawContract == null
                  ? ''
                  : String(rawContract || '')
                      .trim()
                      .toLowerCase();
              return value || null;
            })(),
            functionSelector: (() => {
              const rawSelector = (row.normalizedRequest as Record<string, unknown>)
                .functionSelector;
              const value =
                rawSelector == null
                  ? ''
                  : String(rawSelector || '')
                      .trim()
                      .toLowerCase();
              return value || null;
            })(),
          }
        : {
            action: '',
            chain: null,
            amountMinor: null,
            contractAddress: null,
            functionSelector: null,
          },
  };
}

function decodeAssignment(raw: unknown): DashboardConsolePolicyAssignment | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const id = String(row.id || '').trim();
  const orgId = String(row.orgId || '').trim();
  const scopeTypeRaw = String(row.scopeType || '')
    .trim()
    .toUpperCase();
  const scopeType =
    scopeTypeRaw === 'WALLET'
      ? 'WALLET'
      : scopeTypeRaw === 'ENVIRONMENT'
        ? 'ENVIRONMENT'
        : scopeTypeRaw === 'PROJECT'
          ? 'PROJECT'
          : scopeTypeRaw === 'ORG'
            ? 'ORG'
            : null;
  const scopeId = String(row.scopeId || '').trim();
  const policyId = String(row.policyId || '').trim();
  if (!id || !orgId || !scopeType || !scopeId || !policyId) return null;
  return {
    id,
    orgId,
    scopeType,
    scopeId,
    policyId,
    createdAt: String(row.createdAt || '').trim(),
    updatedAt: String(row.updatedAt || '').trim(),
  };
}

export async function listDashboardPolicies(
  scope: WalletRequestScope,
  input: {
    kind?: DashboardConsolePolicy['kind'];
  } = {},
): Promise<DashboardConsolePolicy[]> {
  const search = new URLSearchParams();
  if (input.kind) search.set('kind', input.kind);
  const listPath = `/console/policies${search.size > 0 ? `?${search.toString()}` : ''}`;
  const response = await fetchWalletConsole({
    method: 'GET',
    path: listPath,
    operation: 'Policy list request',
    scope,
  });
  const body = (await parseConsoleJson(response)) as ConsolePoliciesResponse | null;
  if (!response.ok || body?.ok !== true) {
    throw new Error(consoleErrorMessage(response, body, 'Policy list request failed'));
  }
  const rows = Array.isArray(body?.policies) ? body.policies : [];
  return rows
    .map((entry) => decodePolicy(entry))
    .filter((entry): entry is DashboardConsolePolicy => entry !== null);
}

export async function listDashboardPolicyVersions(
  scope: WalletRequestScope,
  policyId: string,
): Promise<DashboardConsolePolicyVersion[]> {
  const normalizedPolicyId = String(policyId || '').trim();
  if (!normalizedPolicyId) throw new Error('Policy id is required');
  const versionsPath = `/console/policies/${encodeURIComponent(normalizedPolicyId)}/versions`;
  const response = await fetchWalletConsole({
    method: 'GET',
    path: versionsPath,
    operation: 'Policy version list request',
    scope,
  });
  const body = (await parseConsoleJson(response)) as ConsolePolicyVersionsResponse | null;
  if (!response.ok || body?.ok !== true) {
    throw new Error(consoleErrorMessage(response, body, 'Policy version list request failed'));
  }
  const rows = Array.isArray(body?.versions) ? body.versions : [];
  return rows
    .map((entry) => decodePolicyVersion(entry))
    .filter((entry): entry is DashboardConsolePolicyVersion => entry !== null);
}

export async function createDashboardPolicy(
  scope: WalletRequestScope,
  input: {
    kind?: DashboardConsolePolicy['kind'];
    name: string;
    description?: string;
    rules?: Record<string, unknown>;
    assignment?: {
      scopeType: 'ORG' | 'PROJECT' | 'ENVIRONMENT' | 'WALLET';
      scopeId: string;
    };
  },
): Promise<DashboardConsolePolicy> {
  const response = await fetchWalletConsole({
    method: 'POST',
    path: '/console/policies',
    body: input,
    operation: 'Create policy request',
    scope,
  });
  const body = (await parseConsoleJson(response)) as ConsolePolicyResponse | null;
  if (!response.ok || body?.ok !== true) {
    throw new Error(consoleErrorMessage(response, body, 'Create policy request failed'));
  }
  const policy = decodePolicy(body?.policy);
  if (!policy) throw new Error('Create policy response missing policy');
  return policy;
}

export async function updateDashboardPolicy(
  scope: WalletRequestScope,
  input: {
    policyId: string;
    name?: string;
    description?: string;
    rules?: Record<string, unknown>;
  },
): Promise<DashboardConsolePolicy> {
  const policyId = String(input.policyId || '').trim();
  if (!policyId) throw new Error('Policy id is required');
  const updatePath = `/console/policies/${encodeURIComponent(policyId)}`;
  const response = await fetchWalletConsole({
    method: 'PATCH',
    path: updatePath,
    body: {
      ...(input.name ? { name: input.name } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.rules ? { rules: input.rules } : {}),
    },
    operation: 'Update policy request',
    scope,
  });
  const body = (await parseConsoleJson(response)) as ConsolePolicyResponse | null;
  if (!response.ok || body?.ok !== true) {
    throw new Error(consoleErrorMessage(response, body, 'Update policy request failed'));
  }
  const policy = decodePolicy(body?.policy);
  if (!policy) throw new Error('Update policy response missing policy');
  return policy;
}

export async function deleteDashboardPolicy(
  scope: WalletRequestScope,
  input: {
    policyId: string;
  },
): Promise<{ removed: boolean; policy: DashboardConsolePolicy | null }> {
  const policyId = String(input.policyId || '').trim();
  if (!policyId) throw new Error('Policy id is required');
  const environments = await listPolicyRuntimeEnvironments(scope, policyId);
  const deletePath = `/console/policies/${encodeURIComponent(policyId)}`;
  const response = await fetchWalletConsole({
    method: 'DELETE',
    path: deletePath,
    operation: 'Delete policy request',
    scope,
  });
  const body = (await parseConsoleJson(response)) as ConsolePolicyResponse | null;
  if (!response.ok || body?.ok !== true) {
    throw new Error(consoleErrorMessage(response, body, 'Delete policy request failed'));
  }
  if (body?.removed === true) await publishPolicyRuntimeEnvironments(scope, environments);
  return {
    removed: body?.removed === true,
    policy: decodePolicy(body?.policy),
  };
}

export async function publishDashboardPolicy(
  scope: WalletRequestScope,
  input: {
    policyId: string;
    approvalId?: string;
  },
): Promise<DashboardConsolePolicy> {
  const policyId = String(input.policyId || '').trim();
  if (!policyId) throw new Error('Policy id is required');
  const approvalId = String(input.approvalId || '').trim();
  const publishPath = `/console/policies/${encodeURIComponent(policyId)}/publish`;
  const response = await fetchWalletConsole({
    method: 'POST',
    path: publishPath,
    ...(approvalId ? { body: { approvalId } } : {}),
    operation: 'Publish policy request',
    scope,
  });
  const body = (await parseConsoleJson(response)) as ConsolePolicyPublishResponse | null;
  if (!response.ok || body?.ok !== true) {
    throw new Error(consoleErrorMessage(response, body, 'Publish policy request failed'));
  }
  const policy = decodePolicy(body?.result?.policy);
  if (!policy) throw new Error('Publish policy response missing policy');
  if (policy.kind === 'TRANSACTION') {
    await publishPolicyRuntimeEnvironments(
      scope,
      await listPolicyRuntimeEnvironments(scope, policy.id),
    );
  }
  return policy;
}

/**
 * Republishes the environment's runtime snapshot from its current policies.
 * Publishing a policy version does not refresh the runtime snapshot that the
 * relayer / router API reads, so callers that mutate sponsorship policy must
 * republish the snapshot for the change to take effect. The request goes to the
 * lane of the environment that it publishes, which can differ from the page's.
 */
export async function publishCurrentDashboardRuntimeSnapshot(
  scope: WalletRequestScope,
  input: {
    environmentId: string;
    projectId?: string;
  },
): Promise<void> {
  const environmentId = String(input.environmentId || '').trim();
  if (!environmentId) {
    throw new Error('Environment id is required to publish a runtime snapshot');
  }
  const projectId = String(input.projectId || '').trim();
  const path = '/console/runtime-snapshots/publish-current';
  const response = await fetchWalletConsole({
    method: 'POST',
    path,
    body: { environmentId, ...(projectId ? { projectId } : {}) },
    operation: 'Publish current runtime snapshot request',
    scope: { projectId: projectId || scope.projectId, environmentId },
  });
  const body = (await parseConsoleJson(response)) as { ok?: boolean } | null;
  if (!response.ok || body?.ok !== true) {
    throw new Error(
      consoleErrorMessage(response, body, 'Publish current runtime snapshot request failed'),
    );
  }
}

export async function simulateDashboardPolicy(
  scope: WalletRequestScope,
  input: {
    policyId: string;
    action: string;
    chain?: string;
    amountMinor?: number;
    contractAddress?: string;
    functionSelector?: string;
    metadata?: Record<string, unknown>;
  },
): Promise<DashboardConsolePolicySimulation> {
  const policyId = String(input.policyId || '').trim();
  if (!policyId) throw new Error('Policy id is required');
  const simulatePath = `/console/policies/${encodeURIComponent(policyId)}/simulate`;
  const response = await fetchWalletConsole({
    method: 'POST',
    path: simulatePath,
    body: {
      action: input.action,
      ...(input.chain ? { chain: input.chain } : {}),
      ...(input.amountMinor !== undefined ? { amountMinor: input.amountMinor } : {}),
      ...(input.contractAddress ? { contractAddress: input.contractAddress } : {}),
      ...(input.functionSelector ? { functionSelector: input.functionSelector } : {}),
      ...(input.metadata ? { metadata: input.metadata } : {}),
    },
    operation: 'Policy simulation request',
    scope,
  });
  const body = (await parseConsoleJson(response)) as ConsolePolicySimulationResponse | null;
  if (!response.ok || body?.ok !== true) {
    throw new Error(consoleErrorMessage(response, body, 'Policy simulation request failed'));
  }
  const simulation = decodeSimulation(body?.simulation);
  if (!simulation) throw new Error('Policy simulation response missing simulation result');
  return simulation;
}

export async function listDashboardPolicyAssignments(
  scope: WalletRequestScope,
  input: {
    scopeType?: 'ORG' | 'PROJECT' | 'ENVIRONMENT' | 'WALLET';
    scopeId?: string;
  } = {},
): Promise<DashboardConsolePolicyAssignment[]> {
  const params = new URLSearchParams();
  if (input.scopeType) params.set('scopeType', input.scopeType);
  if (input.scopeId) params.set('scopeId', input.scopeId);
  const query = params.toString();
  const assignmentsPath = `/console/policies/assignments${query ? `?${query}` : ''}`;
  const response = await fetchWalletConsole({
    method: 'GET',
    path: assignmentsPath,
    operation: 'Policy assignment list request',
    scope,
  });
  const body = (await parseConsoleJson(response)) as ConsolePolicyAssignmentsResponse | null;
  if (!response.ok || body?.ok !== true) {
    throw new Error(consoleErrorMessage(response, body, 'Policy assignment list request failed'));
  }
  const rows = Array.isArray(body?.assignments) ? body.assignments : [];
  return rows
    .map((entry) => decodeAssignment(entry))
    .filter((entry): entry is DashboardConsolePolicyAssignment => entry !== null);
}

function assignmentIncludesEnvironment(
  assignment: DashboardConsolePolicyAssignment,
  environment: DashboardConsoleEnvironment,
): boolean {
  switch (assignment.scopeType) {
    case 'ORG':
      return assignment.scopeId === assignment.orgId;
    case 'PROJECT':
      return assignment.scopeId === environment.projectId;
    case 'ENVIRONMENT':
      return assignment.scopeId === environment.id;
    case 'WALLET':
      return false;
    default: {
      const unexpected: never = assignment.scopeType;
      throw new Error(`Unknown policy scope: ${unexpected}`);
    }
  }
}

async function listPolicyRuntimeEnvironments(
  scope: WalletRequestScope,
  policyId: string,
): Promise<DashboardConsoleEnvironment[]> {
  const assignments = await listDashboardPolicyAssignments(scope);
  const policyAssignments: DashboardConsolePolicyAssignment[] = [];
  for (const assignment of assignments) {
    if (assignment.policyId === policyId) policyAssignments.push(assignment);
  }
  if (policyAssignments.length === 0) return [];
  const environments = await listDashboardEnvironments({ status: 'ACTIVE' });
  const affected: DashboardConsoleEnvironment[] = [];
  for (const environment of environments) {
    for (const assignment of policyAssignments) {
      if (assignmentIncludesEnvironment(assignment, environment)) {
        affected.push(environment);
        break;
      }
    }
  }
  return affected;
}

async function publishPolicyRuntimeEnvironments(
  scope: WalletRequestScope,
  environments: readonly DashboardConsoleEnvironment[],
): Promise<void> {
  for (const environment of environments) {
    await publishCurrentDashboardRuntimeSnapshot(scope, {
      projectId: environment.projectId,
      environmentId: environment.id,
    });
  }
}

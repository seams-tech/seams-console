import {
  approveDashboardApproval,
  createDashboardApproval,
} from '../approvals/consoleApprovalsApi';
import {
  createDashboardPolicy,
  deleteDashboardPolicy,
  listDashboardPolicies,
  publishCurrentDashboardRuntimeSnapshot,
  publishDashboardPolicy,
  updateDashboardPolicy,
  type DashboardConsolePolicy,
} from '../policy-engine/consolePoliciesApi';
import type { WalletRequestScope } from '../consoleWalletHttp';
import { keccak256Bytes } from '@seams/mpc-wallet/client';
import {
  ConsoleDecodeError,
  decodeConsoleEnum,
  decodeConsoleMinorAmount,
} from '@core/dashboard/consoleDecode';

export interface DashboardGasSponsorshipAllowedCall {
  chainId: number;
  to: string;
  functionSignature: string;
  selector: string;
  maxGasLimit: string;
  maxValueWei: string;
}

export interface DashboardGasSponsorshipAllowedDelegateAction {
  receiverId: string;
  methods: string[];
  maxDepositYocto: string;
  allowTransfers: boolean;
}

export type DashboardGasSponsorshipExecutionMode = 'evm_eoa' | 'near_delegate';
export type DashboardGasSponsorshipSpendCapMode = 'NONE' | 'CHAIN_TOTAL' | 'WALLET_CHAIN_TOTAL';
export type DashboardGasSponsorshipSpendCapPeriod = 'WEEKLY' | 'MONTHLY';

export interface DashboardGasSponsorshipSpendCap {
  mode: DashboardGasSponsorshipSpendCapMode;
  period: DashboardGasSponsorshipSpendCapPeriod;
  capsByChain: Array<{
    chainId: number;
    capMinor: number;
  }>;
}

interface DashboardGasSponsorshipPolicyBase {
  id: string;
  scopeType: string;
  projectId: string | null;
  environmentId: string | null;
  scopePolicyId: string | null;
  scopePolicyName: string | null;
  walletSegmentId: string | null;
  name: string;
  templateId: string | null;
  networkClass: string;
  enabled: boolean;
  publicationStatus: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  executionMode: DashboardGasSponsorshipExecutionMode;
  spendCap: DashboardGasSponsorshipSpendCap;
  updatedAt: string;
}

export interface DashboardGasSponsorshipEvmPolicy extends DashboardGasSponsorshipPolicyBase {
  kind: 'evm_call';
  executionMode: 'evm_eoa';
  allowedCalls: DashboardGasSponsorshipAllowedCall[];
}

export interface DashboardGasSponsorshipNearPolicy extends DashboardGasSponsorshipPolicyBase {
  kind: 'near_delegate';
  executionMode: 'near_delegate';
  allowedDelegateActions: DashboardGasSponsorshipAllowedDelegateAction[];
}

export type DashboardGasSponsorshipPolicy =
  | DashboardGasSponsorshipEvmPolicy
  | DashboardGasSponsorshipNearPolicy;

function normalizeString(value: unknown): string {
  return String(value || '').trim();
}

function bytesToHex(bytes: Uint8Array): `0x${string}` {
  return `0x${Array.from(bytes)
    .map((entry) => entry.toString(16).padStart(2, '0'))
    .join('')}` as `0x${string}`;
}

function deriveFunctionSelector(functionSignature: string): string {
  const digest = keccak256Bytes(new TextEncoder().encode(functionSignature));
  return bytesToHex(digest.slice(0, 4)).toLowerCase();
}

function readObject(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

function decodeAllowedCalls(raw: unknown): DashboardGasSponsorshipAllowedCall[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
      const row = entry as Record<string, unknown>;
      const to = normalizeString(row.to);
      const functionSignature = normalizeString(row.functionSignature);
      const selector =
        normalizeString(row.selector) ||
        (functionSignature ? deriveFunctionSelector(functionSignature) : '');
      const maxGasLimit = normalizeString(row.maxGasLimit);
      const maxValueWei = normalizeString(row.maxValueWei) || '0';
      const chainId = Number(row.chainId || 0);
      if (
        !to ||
        !selector ||
        !functionSignature ||
        !maxGasLimit ||
        !Number.isFinite(chainId) ||
        chainId <= 0
      ) {
        return null;
      }
      return {
        chainId,
        to,
        functionSignature,
        selector,
        maxGasLimit,
        maxValueWei,
      };
    })
    .filter((entry): entry is DashboardGasSponsorshipAllowedCall => entry !== null);
}

function decodeAllowedDelegateActions(
  raw: unknown,
): DashboardGasSponsorshipAllowedDelegateAction[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
      const row = entry as Record<string, unknown>;
      const receiverId = normalizeString(row.receiverId);
      const methods = Array.isArray(row.methods)
        ? Array.from(new Set(row.methods.map((value) => normalizeString(value)).filter(Boolean)))
        : [];
      const maxDepositYocto = normalizeString(row.maxDepositYocto) || '0';
      const allowTransfers = row.allowTransfers === true;
      if (!receiverId || !maxDepositYocto) return null;
      return {
        receiverId,
        methods,
        maxDepositYocto,
        allowTransfers,
      };
    })
    .filter((entry): entry is DashboardGasSponsorshipAllowedDelegateAction => entry !== null);
}

const SPEND_CAP_MODES: readonly DashboardGasSponsorshipSpendCapMode[] = [
  'NONE',
  'CHAIN_TOTAL',
  'WALLET_CHAIN_TOTAL',
];

const SPEND_CAP_PERIODS: readonly DashboardGasSponsorshipSpendCapPeriod[] = ['WEEKLY', 'MONTHLY'];

/**
 * The spend cap as the server sent it. The server always sends a mode and a
 * period, so a missing or unknown part is a decode error: it never reads as
 * "no cap" (NONE) or as a guessed period.
 */
function decodeSpendCap(raw: unknown): DashboardGasSponsorshipSpendCap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ConsoleDecodeError('gas sponsorship spendCap', raw);
  }
  const row = raw as Record<string, unknown>;
  const mode = decodeConsoleEnum(row.mode, SPEND_CAP_MODES, 'gas sponsorship spendCap mode');
  const period = decodeConsoleEnum(
    row.period,
    SPEND_CAP_PERIODS,
    'gas sponsorship spendCap period',
  );
  if (mode === 'NONE') return { mode, period, capsByChain: [] };
  if (!Array.isArray(row.capsByChain)) {
    throw new ConsoleDecodeError('gas sponsorship spendCap capsByChain', row.capsByChain);
  }
  const capsByChain = new Map<number, DashboardGasSponsorshipSpendCap['capsByChain'][number]>();
  for (const entry of row.capsByChain) {
    const cap = readObject(entry);
    const chainId = cap.chainId;
    if (typeof chainId !== 'number' || !Number.isSafeInteger(chainId) || chainId <= 0) {
      throw new ConsoleDecodeError('gas sponsorship spend cap chainId', chainId);
    }
    const capMinor = decodeConsoleMinorAmount(cap.capMinor, 'gas sponsorship spend cap capMinor');
    if (capMinor < 0) throw new ConsoleDecodeError('gas sponsorship spend cap capMinor', capMinor);
    capsByChain.set(chainId, { chainId, capMinor });
  }
  return { mode, period, capsByChain: Array.from(capsByChain.values()) };
}

function decodeGasSponsorshipPolicy(
  policy: DashboardConsolePolicy,
  policyNamesById: ReadonlyMap<string, string>,
): DashboardGasSponsorshipPolicy | null {
  if (policy.kind !== 'GAS_SPONSORSHIP') return null;
  const rules = readObject(policy.rules);
  const scopePolicyId = normalizeString(rules.scopePolicyId) || null;
  const common = {
    id: policy.id,
    scopeType: normalizeString(rules.scopeType) || 'ENVIRONMENT',
    projectId: normalizeString(rules.projectId) || null,
    environmentId: normalizeString(rules.environmentId) || null,
    scopePolicyId,
    scopePolicyName: scopePolicyId ? policyNamesById.get(scopePolicyId) || null : null,
    walletSegmentId: normalizeString(rules.walletSegmentId) || null,
    name: normalizeString(policy.name) || 'Gas Sponsorship Policy',
    templateId: normalizeString(rules.templateId) || null,
    networkClass: normalizeString(rules.networkClass) || 'ANY',
    enabled: rules.enabled !== false,
    publicationStatus: policy.status,
    spendCap: decodeSpendCap(rules.spendCap),
    updatedAt: normalizeString(policy.updatedAt),
  };
  if (normalizeString(rules.kind).toLowerCase() === 'near_delegate') {
    return {
      ...common,
      kind: 'near_delegate',
      executionMode: 'near_delegate',
      allowedDelegateActions: decodeAllowedDelegateActions(rules.allowedDelegateActions),
    };
  }
  return {
    ...common,
    kind: 'evm_call',
    executionMode: 'evm_eoa',
    allowedCalls: decodeAllowedCalls(rules.allowedCalls),
  };
}

function matchesScopeFilter(
  policy: DashboardGasSponsorshipPolicy,
  input: { environmentId?: string; projectId?: string },
): boolean {
  if (input.environmentId && policy.environmentId !== input.environmentId) return false;
  if (input.projectId && policy.projectId !== input.projectId) return false;
  return true;
}

function splitGasPolicyMutationInput(input: Record<string, unknown>): {
  name: string;
  rules: Record<string, unknown>;
} {
  const name = normalizeString(input.name) || 'Gas Sponsorship Policy';
  const rules: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === 'name') continue;
    rules[key] = value;
  }
  return { name, rules };
}

async function getDashboardGasSponsorshipPolicyById(
  scope: WalletRequestScope,
  policyId: string,
): Promise<DashboardGasSponsorshipPolicy> {
  const policies = await listDashboardPolicies(scope);
  const policyNamesById = new Map(
    policies.map((entry) => [entry.id, normalizeString(entry.name) || entry.id]),
  );
  const policy = policies.find((entry) => entry.id === policyId) || null;
  const gasPolicy = policy ? decodeGasSponsorshipPolicy(policy, policyNamesById) : null;
  if (!gasPolicy) {
    throw new Error(`Gas sponsorship policy ${policyId} was not found after publish`);
  }
  return gasPolicy;
}

async function publishGasSponsorshipPolicy(
  scope: WalletRequestScope,
  policy: DashboardConsolePolicy,
): Promise<DashboardConsolePolicy> {
  const rules = readObject(policy.rules);
  const projectId = normalizeString(rules.projectId);
  const environmentId = normalizeString(rules.environmentId);
  const approval = await createDashboardApproval(scope, {
    operationType: 'POLICY_PUBLISH',
    reason: `Publish gas sponsorship policy ${policy.name || policy.id}.`,
    ...(projectId ? { projectId } : {}),
    ...(environmentId ? { environmentId } : {}),
    resourceType: 'policy',
    resourceId: policy.id,
    metadata: { policyId: policy.id, policyKind: policy.kind },
  });
  const approved = await approveDashboardApproval(scope, {
    approvalId: approval.id,
    reason: 'Approved from Gas Sponsorship settings.',
  });
  if (approved.status !== 'APPROVED') {
    throw new Error(`Approval request ${approved.id} is ${approved.status}; expected APPROVED`);
  }
  const published = await publishDashboardPolicy(scope, {
    policyId: policy.id,
    approvalId: approved.id,
  });
  await republishRuntimeSnapshotForScope(scope, readObject(published.rules));
  return published;
}

export async function listDashboardGasSponsorshipPolicies(
  scope: WalletRequestScope,
  input: {
    environmentId?: string;
    projectId?: string;
  } = {},
): Promise<DashboardGasSponsorshipPolicy[]> {
  const policies = await listDashboardPolicies(scope);
  const policyNamesById = new Map(
    policies.map((entry) => [entry.id, normalizeString(entry.name) || entry.id]),
  );
  return policies
    .map((entry) => decodeGasSponsorshipPolicy(entry, policyNamesById))
    .filter((entry): entry is DashboardGasSponsorshipPolicy => entry !== null)
    .filter((entry) => matchesScopeFilter(entry, input));
}

export async function createDashboardGasSponsorshipPolicy(
  scope: WalletRequestScope,
  input: Record<string, unknown>,
): Promise<DashboardGasSponsorshipPolicy> {
  const { name, rules } = splitGasPolicyMutationInput(input);
  const created = await createDashboardPolicy(scope, {
    kind: 'GAS_SPONSORSHIP',
    name,
    rules,
  });
  const published = await publishGasSponsorshipPolicy(scope, created);
  return await getDashboardGasSponsorshipPolicyById(scope, published.id);
}

/**
 * A published gas-sponsorship policy only reaches the relayer via the
 * environment's runtime snapshot, which policy publication does not refresh.
 * Republish it so the new/updated policy takes effect immediately. The snapshot
 * is per-environment, so this only runs for environment-scoped mutations.
 */
async function republishRuntimeSnapshotForScope(
  scope: WalletRequestScope,
  input: Record<string, unknown>,
): Promise<void> {
  const environmentId = normalizeString((input as { environmentId?: unknown }).environmentId);
  if (!environmentId) return;
  const projectId = normalizeString((input as { projectId?: unknown }).projectId);
  await publishCurrentDashboardRuntimeSnapshot(scope, {
    environmentId,
    ...(projectId ? { projectId } : {}),
  });
}

export async function updateDashboardGasSponsorshipPolicy(
  scope: WalletRequestScope,
  policyIdRaw: string,
  input: Record<string, unknown>,
): Promise<DashboardGasSponsorshipPolicy> {
  const policyId = normalizeString(policyIdRaw);
  if (!policyId) throw new Error('Gas sponsorship policy id is required');
  const { name, rules } = splitGasPolicyMutationInput(input);
  const updated = await updateDashboardPolicy(scope, {
    policyId,
    ...(Object.prototype.hasOwnProperty.call(input, 'name') ? { name } : {}),
    rules,
  });
  const published = await publishGasSponsorshipPolicy(scope, updated);
  return await getDashboardGasSponsorshipPolicyById(scope, published.id);
}

/**
 * Enables/disables a policy by flipping only the `enabled` flag while preserving
 * every other rule. A naive `updateDashboardGasSponsorshipPolicy(id, { enabled })`
 * would replace the whole rules object with `{ enabled }`, wiping the policy's
 * kind/scope/allowed actions so it decodes as invalid and vanishes from the list.
 */
export async function setDashboardGasSponsorshipPolicyEnabled(
  scope: WalletRequestScope,
  policyIdRaw: string,
  enabled: boolean,
): Promise<DashboardGasSponsorshipPolicy> {
  const policyId = normalizeString(policyIdRaw);
  if (!policyId) throw new Error('Gas sponsorship policy id is required');
  const existing = (await listDashboardPolicies(scope)).find((entry) => entry.id === policyId);
  if (!existing) throw new Error(`Gas sponsorship policy ${policyId} was not found`);
  const rules = { ...readObject(existing.rules), enabled };
  const updated = await updateDashboardPolicy(scope, { policyId, rules });
  const published = await publishGasSponsorshipPolicy(scope, updated);
  return await getDashboardGasSponsorshipPolicyById(scope, published.id);
}

/**
 * Deletes a gas-sponsorship policy and republishes the environment runtime
 * snapshot so the relayer stops honoring it immediately.
 */
export async function deleteDashboardGasSponsorshipPolicy(
  scope: WalletRequestScope,
  policyIdRaw: string,
): Promise<void> {
  const policyId = normalizeString(policyIdRaw);
  if (!policyId) throw new Error('Gas sponsorship policy id is required');
  const existing = (await listDashboardPolicies(scope)).find((entry) => entry.id === policyId);
  await deleteDashboardPolicy(scope, { policyId });
  if (existing) {
    // Snapshot is resolved from the remaining policies, so this drops the
    // deleted policy from what the relayer sees.
    await republishRuntimeSnapshotForScope(scope, readObject(existing.rules));
  }
}

import { consoleErrorMessage, parseConsoleJson } from '@core/dashboard/consoleHttp';
import { decodeConsoleEnum } from '@core/dashboard/consoleDecode';
import { fetchWalletConsole, type WalletRequestScope } from '../consoleWalletHttp';

export type DashboardConsoleApprovalOperationType = 'POLICY_PUBLISH' | 'KEY_EXPORT';

export type DashboardConsoleApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELED';
export type DashboardConsolePolicyKind = 'TRANSACTION' | 'GAS_SPONSORSHIP';

export type DashboardConsoleApprovalDecision = 'APPROVE' | 'REJECT';

export interface DashboardConsoleApprovalDecisionRecord {
  decision: DashboardConsoleApprovalDecision;
  actorUserId: string;
  reason: string;
  mfaVerified: boolean;
  decidedAt: string;
}

export interface DashboardConsoleApprovalRequest {
  id: string;
  orgId: string;
  operationType: DashboardConsoleApprovalOperationType;
  status: DashboardConsoleApprovalStatus;
  reason: string;
  requestedByUserId: string;
  requiredApprovals: number;
  requireMfa: boolean;
  projectId: string | null;
  environmentId: string | null;
  resourceType: string | null;
  resourceId: string | null;
  policyId: string | null;
  policyName: string | null;
  policyKind: DashboardConsolePolicyKind | null;
  metadata: Record<string, unknown>;
  decisions: DashboardConsoleApprovalDecisionRecord[];
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
}

interface ConsoleApprovalsListResponse {
  ok?: boolean;
  message?: string;
  approvals?: unknown;
}

interface ConsoleApprovalsMutationResponse {
  ok?: boolean;
  message?: string;
  approval?: unknown;
}

const OPERATION_TYPES: readonly DashboardConsoleApprovalOperationType[] = [
  'POLICY_PUBLISH',
  'KEY_EXPORT',
];

const STATUSES: readonly DashboardConsoleApprovalStatus[] = [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'CANCELED',
];

const DECISIONS: readonly DashboardConsoleApprovalDecision[] = ['APPROVE', 'REJECT'];

function normalizeString(value: unknown): string {
  return String(value || '').trim();
}

function decodePolicyKind(raw: unknown): DashboardConsolePolicyKind | null {
  const value = normalizeString(raw).toUpperCase();
  if (value === 'TRANSACTION' || value === 'GAS_SPONSORSHIP') return value;
  return null;
}

function decodeDecision(raw: unknown): DashboardConsoleApprovalDecisionRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const decision = decodeConsoleEnum(row.decision, DECISIONS, 'approval decision');
  const actorUserId = normalizeString(row.actorUserId);
  const reason = normalizeString(row.reason);
  const decidedAt = normalizeString(row.decidedAt);
  if (!actorUserId || !reason || !decidedAt) return null;
  return {
    decision,
    actorUserId,
    reason,
    mfaVerified: row.mfaVerified === true,
    decidedAt,
  };
}

function decodeApproval(raw: unknown): DashboardConsoleApprovalRequest | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const id = normalizeString(row.id);
  const orgId = normalizeString(row.orgId);
  const reason = normalizeString(row.reason);
  const requestedByUserId = normalizeString(row.requestedByUserId);
  const createdAt = normalizeString(row.createdAt);
  const updatedAt = normalizeString(row.updatedAt);
  if (!id || !orgId || !requestedByUserId || !createdAt || !updatedAt) return null;
  const metadata =
    row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
      ? (row.metadata as Record<string, unknown>)
      : {};
  const decisionsRaw = Array.isArray(row.decisions) ? row.decisions : [];
  return {
    id,
    orgId,
    operationType: decodeConsoleEnum(row.operationType, OPERATION_TYPES, 'approval operationType'),
    status: decodeConsoleEnum(row.status, STATUSES, 'approval status'),
    reason,
    requestedByUserId,
    requiredApprovals: Math.max(1, Number(row.requiredApprovals || 1)),
    requireMfa: row.requireMfa === true,
    projectId: normalizeString(row.projectId) || null,
    environmentId: normalizeString(row.environmentId) || null,
    resourceType: normalizeString(row.resourceType) || null,
    resourceId: normalizeString(row.resourceId) || null,
    policyId: normalizeString(row.policyId) || null,
    policyName: normalizeString(row.policyName) || null,
    policyKind: decodePolicyKind(row.policyKind),
    metadata,
    decisions: decisionsRaw
      .map((entry) => decodeDecision(entry))
      .filter((entry): entry is DashboardConsoleApprovalDecisionRecord => entry !== null),
    createdAt,
    updatedAt,
    resolvedAt: normalizeString(row.resolvedAt) || null,
  };
}

export async function listDashboardApprovals(
  scope: WalletRequestScope,
  input?: {
    status?: DashboardConsoleApprovalStatus;
    operationType?: DashboardConsoleApprovalOperationType;
    projectId?: string;
    environmentId?: string;
  },
): Promise<DashboardConsoleApprovalRequest[]> {
  const search = new URLSearchParams();
  if (input?.status) search.set('status', input.status);
  if (input?.operationType) search.set('operationType', input.operationType);
  if (input?.projectId) search.set('projectId', input.projectId);
  if (input?.environmentId) search.set('environmentId', input.environmentId);
  const response = await fetchWalletConsole({
    method: 'GET',
    path: `/console/approvals${search.size > 0 ? `?${search.toString()}` : ''}`,
    operation: 'Approvals request',
    scope,
  });
  const body = (await parseConsoleJson(response)) as ConsoleApprovalsListResponse | null;
  if (!response.ok || body?.ok !== true) {
    throw new Error(consoleErrorMessage(response, body, 'Approvals request failed'));
  }
  const rows = Array.isArray(body?.approvals) ? body.approvals : [];
  return rows
    .map((entry) => decodeApproval(entry))
    .filter((entry): entry is DashboardConsoleApprovalRequest => entry !== null);
}

export async function createDashboardApproval(
  scope: WalletRequestScope,
  input: {
    id?: string;
    operationType: DashboardConsoleApprovalOperationType;
    reason: string;
    projectId?: string;
    environmentId?: string;
    resourceType?: string;
    resourceId?: string;
    metadata?: Record<string, unknown>;
  },
): Promise<DashboardConsoleApprovalRequest> {
  const response = await fetchWalletConsole({
    method: 'POST',
    path: '/console/approvals',
    body: input,
    operation: 'Create approval request',
    scope,
  });
  const body = (await parseConsoleJson(response)) as ConsoleApprovalsMutationResponse | null;
  if (!response.ok || body?.ok !== true) {
    throw new Error(consoleErrorMessage(response, body, 'Create approval request failed'));
  }
  const approval = decodeApproval(body?.approval);
  if (!approval) throw new Error('Create approval response was invalid');
  return approval;
}

export async function approveDashboardApproval(
  scope: WalletRequestScope,
  input: {
    approvalId: string;
    reason: string;
  },
): Promise<DashboardConsoleApprovalRequest> {
  const approvalId = normalizeString(input.approvalId);
  if (!approvalId) throw new Error('Approval request id is required');
  const approvePath = `/console/approvals/${encodeURIComponent(approvalId)}/approve`;
  const response = await fetchWalletConsole({
    method: 'POST',
    path: approvePath,
    body: {
      reason: input.reason,
    },
    operation: 'Approve request',
    scope,
  });
  const body = (await parseConsoleJson(response)) as ConsoleApprovalsMutationResponse | null;
  if (!response.ok || body?.ok !== true) {
    throw new Error(consoleErrorMessage(response, body, 'Approve request failed'));
  }
  const approval = decodeApproval(body?.approval);
  if (!approval) throw new Error('Approve response was invalid');
  return approval;
}

export async function rejectDashboardApproval(
  scope: WalletRequestScope,
  input: {
    approvalId: string;
    reason: string;
  },
): Promise<DashboardConsoleApprovalRequest> {
  const approvalId = normalizeString(input.approvalId);
  if (!approvalId) throw new Error('Approval request id is required');
  const rejectPath = `/console/approvals/${encodeURIComponent(approvalId)}/reject`;
  const response = await fetchWalletConsole({
    method: 'POST',
    path: rejectPath,
    body: {
      reason: input.reason,
    },
    operation: 'Reject request',
    scope,
  });
  const body = (await parseConsoleJson(response)) as ConsoleApprovalsMutationResponse | null;
  if (!response.ok || body?.ok !== true) {
    throw new Error(consoleErrorMessage(response, body, 'Reject request failed'));
  }
  const approval = decodeApproval(body?.approval);
  if (!approval) throw new Error('Reject response was invalid');
  return approval;
}

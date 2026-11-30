import { consoleErrorMessage, parseConsoleJson } from '@core/dashboard/consoleHttp';
import { fetchWalletConsole, type WalletRequestScope } from './consoleWalletHttp';

export type DashboardConsolePolicyKind = 'TRANSACTION' | 'GAS_SPONSORSHIP';

export interface DashboardPolicyCoveragePolicy {
  policyId: string;
  policyName: string | null;
  policyKind: DashboardConsolePolicyKind | null;
  walletCount: number;
  activeWalletCount: number;
  archivedWalletCount: number;
  totalBalanceMinor: number;
  lastActivityAt: string | null;
}

export interface DashboardPolicyCoverageWalletSample {
  id: string;
  address: string;
  chain: string;
  status: string;
  balanceMinor: number;
  policyId: string | null;
  policyName: string | null;
  policyKind: DashboardConsolePolicyKind | null;
  userId: string;
  lastActivityAt: string | null;
  updatedAt: string;
}

export interface DashboardPolicyCoverage {
  scope: { projectId: string | null; environmentId: string | null };
  totals: {
    walletCount: number;
    policyCount: number;
    unassignedWalletCount: number;
    activeWalletCount: number;
    archivedWalletCount: number;
  };
  policies: DashboardPolicyCoveragePolicy[];
  unassignedWalletSample: DashboardPolicyCoverageWalletSample[];
  truncated: boolean;
}

interface ConsolePolicyCoverageResponse {
  ok?: boolean;
  message?: string;
  coverage?: unknown;
}

function decodePolicyKind(raw: unknown): DashboardConsolePolicyKind | null {
  const value = String(raw || '')
    .trim()
    .toUpperCase();
  if (value === 'TRANSACTION' || value === 'GAS_SPONSORSHIP') return value;
  return null;
}

function decodePolicyCoverage(raw: unknown): DashboardPolicyCoverage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const totalsRaw =
    row.totals && typeof row.totals === 'object' && !Array.isArray(row.totals)
      ? (row.totals as Record<string, unknown>)
      : {};
  const scopeRaw =
    row.scope && typeof row.scope === 'object' && !Array.isArray(row.scope)
      ? (row.scope as Record<string, unknown>)
      : {};
  const policiesRaw = Array.isArray(row.policies) ? row.policies : [];
  const sampleRaw = Array.isArray(row.unassignedWalletSample) ? row.unassignedWalletSample : [];
  const policies: DashboardPolicyCoveragePolicy[] = [];
  for (const entry of policiesRaw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const policy = entry as Record<string, unknown>;
    policies.push({
      policyId: String(policy.policyId || '').trim() || 'unassigned',
      policyName: policy.policyName == null ? null : String(policy.policyName || '').trim() || null,
      policyKind: decodePolicyKind(policy.policyKind),
      walletCount: Number(policy.walletCount || 0),
      activeWalletCount: Number(policy.activeWalletCount || 0),
      archivedWalletCount: Number(policy.archivedWalletCount || 0),
      totalBalanceMinor: Number(policy.totalBalanceMinor || 0),
      lastActivityAt:
        policy.lastActivityAt == null ? null : String(policy.lastActivityAt || '').trim() || null,
    });
  }
  const unassignedWalletSample: DashboardPolicyCoverageWalletSample[] = [];
  for (const entry of sampleRaw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const wallet = entry as Record<string, unknown>;
    const id = String(wallet.id || '').trim();
    if (!id) continue;
    unassignedWalletSample.push({
      id,
      address: String(wallet.address || '').trim(),
      chain: String(wallet.chain || '').trim(),
      status: String(wallet.status || '').trim(),
      balanceMinor: Number(wallet.balanceMinor || 0),
      policyId: wallet.policyId == null ? null : String(wallet.policyId || '').trim() || null,
      policyName: wallet.policyName == null ? null : String(wallet.policyName || '').trim() || null,
      policyKind: decodePolicyKind(wallet.policyKind),
      userId: String(wallet.userId || '').trim(),
      lastActivityAt:
        wallet.lastActivityAt == null ? null : String(wallet.lastActivityAt || '').trim() || null,
      updatedAt: String(wallet.updatedAt || '').trim(),
    });
  }
  return {
    scope: {
      projectId:
        scopeRaw.projectId == null ? null : String(scopeRaw.projectId || '').trim() || null,
      environmentId:
        scopeRaw.environmentId == null ? null : String(scopeRaw.environmentId || '').trim() || null,
    },
    totals: {
      walletCount: Number(totalsRaw.walletCount || 0),
      policyCount: Number(totalsRaw.policyCount || 0),
      unassignedWalletCount: Number(totalsRaw.unassignedWalletCount || 0),
      activeWalletCount: Number(totalsRaw.activeWalletCount || 0),
      archivedWalletCount: Number(totalsRaw.archivedWalletCount || 0),
    },
    policies,
    unassignedWalletSample,
    truncated: row.truncated === true,
  };
}

export async function getDashboardPolicyCoverage(
  scope: WalletRequestScope,
  input: {
    projectId?: string;
    environmentId?: string;
  } = {},
): Promise<DashboardPolicyCoverage> {
  const params = new URLSearchParams();
  if (input.projectId) params.set('projectId', input.projectId);
  if (input.environmentId) params.set('environmentId', input.environmentId);
  const suffix = params.toString();
  const response = await fetchWalletConsole({
    method: 'GET',
    path: `/console/policy/coverage${suffix ? `?${suffix}` : ''}`,
    operation: 'Console insights request',
    scope,
  });
  const body = (await parseConsoleJson(response)) as ConsolePolicyCoverageResponse | null;
  if (!response.ok || body?.ok !== true) {
    throw new Error(consoleErrorMessage(response, body, 'Console insights request failed'));
  }
  const coverage = decodePolicyCoverage(body.coverage);
  if (!coverage) throw new Error('Policy coverage response was invalid');
  return coverage;
}

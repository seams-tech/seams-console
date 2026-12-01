import { expect, test } from '@playwright/test';
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Miniflare } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';

// The account copy of a lane: it finds each storage namespace of each regional signer database
// and copies it into the Auth Worker's database. The databases are local D1 databases with the
// schema that @seams/host ships. The copy itself has its own cases in the Wallet repository.

type D1 = Awaited<ReturnType<Miniflare['getD1Database']>>;
type CopyOutcome = {
  readonly results: readonly {
    readonly region: string;
    readonly namespace: string;
    readonly report: { readonly wallets: number; readonly accounts: number; complete: boolean };
  }[];
  readonly complete: boolean;
};
type CopyModule = {
  readonly laneDatabases: (lane: unknown) => {
    readonly signers: readonly { region: string; binding: string; name: string; id: string }[];
    readonly auth: { binding: string; name: string; id: string };
  };
  readonly copyLaneAccounts: (input: {
    signers: readonly { region: string; database: D1 }[];
    auth: D1;
  }) => Promise<CopyOutcome>;
};
type LaneModule = { readonly readBackendLane: (laneId: string) => unknown };

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const load = <T>(file: string) =>
  import(pathToFileURL(path.join(repoRoot, file)).href) as Promise<T>;
const hostRoot = path.dirname(createRequire(import.meta.url).resolve('@seams/host/package.json'));

async function migrate(database: D1, directory: string): Promise<void> {
  for (const name of (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort()) {
    const sql = await readFile(path.join(directory, name), 'utf8');
    for (const statement of unstable_splitSqlQuery(sql)) await database.prepare(statement).run();
  }
}

async function addWallet(database: D1, namespace: string, walletId: string): Promise<void> {
  await database
    .prepare(
      `INSERT INTO wallets (namespace, org_id, project_id, env_id, wallet_id, record_json,
         created_at_ms, updated_at_ms) VALUES (?, 'org-1', 'project-1', 'env-1', ?, ?, 100, 100)`,
    )
    .bind(namespace, walletId, JSON.stringify({ version: 'wallet_v1', walletId }))
    .run();
}

test('the copy takes each namespace of each signer database, and can run again', async () => {
  const runtime = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response("copy"); } };',
    compatibilityDate: '2026-04-17',
    d1Databases: { SIGNER_US: 'signer-us', SIGNER_APAC: 'signer-apac', AUTH_DB: 'auth' },
  });
  try {
    const us = await runtime.getD1Database('SIGNER_US');
    const apac = await runtime.getD1Database('SIGNER_APAC');
    const auth = await runtime.getD1Database('AUTH_DB');
    await migrate(us, path.join(hostRoot, 'migrations/d1-signer'));
    await migrate(apac, path.join(hostRoot, 'migrations/d1-signer'));
    await migrate(auth, path.join(hostRoot, 'dist/migrations/d1-auth'));
    await addWallet(us, 'staging', 'wallet-us-1');
    await addWallet(us, 'staging', 'wallet-us-2');
    await addWallet(us, 'staging-old', 'wallet-us-3');
    await addWallet(apac, 'staging', 'wallet-apac-1');

    const { copyLaneAccounts } = await load<CopyModule>('scripts/copy-wallet-accounts-to-auth.mjs');
    const copy = () =>
      copyLaneAccounts({
        signers: [
          { region: 'US', database: us },
          { region: 'APAC', database: apac },
        ],
        auth,
      });
    const outcome = await copy();
    expect(outcome.complete).toBe(true);
    expect(
      outcome.results.map(({ region, namespace, report }) => [region, namespace, report.wallets]),
    ).toEqual([
      ['US', 'staging', 2],
      ['US', 'staging-old', 1],
      ['APAC', 'staging', 1],
    ]);
    expect(await copy()).toEqual(outcome);
    const accounts = await auth.prepare('SELECT account_id FROM auth_accounts ORDER BY 1').all();
    expect(accounts.results.map((row) => row.account_id)).toEqual([
      'wallet-apac-1',
      'wallet-us-1',
      'wallet-us-2',
      'wallet-us-3',
    ]);
  } finally {
    await runtime.dispose();
  }
});

test('the copy needs the Auth Worker database, and binds each region and that database', async () => {
  const { laneDatabases } = await load<CopyModule>('scripts/copy-wallet-accounts-to-auth.mjs');
  const { readBackendLane } = await load<LaneModule>('scripts/deployment-targets.mjs');
  const lane = structuredClone(readBackendLane('staging-testnet')) as {
    provisioning: {
      gatewayDeploymentConfig: {
        resources: { authWorker: { d1: Record<string, string> } };
      };
    };
  };
  const authWorker = lane.provisioning.gatewayDeploymentConfig.resources.authWorker;
  authWorker.d1 = { kind: 'pending', name: 'seams-auth-staging-sin' };
  expect(() => laneDatabases(lane)).toThrow('the Auth Worker D1 allocation is pending');

  authWorker.d1 = {
    kind: 'allocated',
    name: 'seams-auth-staging-sin',
    id: '00000000-0000-4000-8000-000000000001',
  };
  const databases = laneDatabases(lane);
  expect(databases.signers.map(({ region, binding }) => [region, binding])).toEqual([
    ['US', 'SIGNER_DB_US'],
    ['WEUR', 'SIGNER_DB_WEUR'],
    ['APAC', 'SIGNER_DB_APAC'],
    ['OC', 'SIGNER_DB_OC'],
  ]);
  expect(databases.signers.find(({ region }) => region === 'APAC')?.name).toBe(
    'seams-signer-staging-sin',
  );
  expect(databases.auth).toEqual({
    binding: 'AUTH_DB',
    name: 'seams-auth-staging-sin',
    id: '00000000-0000-4000-8000-000000000001',
  });
});

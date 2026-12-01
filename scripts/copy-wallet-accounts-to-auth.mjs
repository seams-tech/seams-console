#!/usr/bin/env node

// Copies the sign-in records of a lane into its Auth Worker database: each wallet becomes an
// account, and each wallet method becomes an auth method, by `copyWalletMethodsToAuth` of
// @seams/host/auth-worker. It reads each regional signer database and changes nothing there,
// and it can run again. The operator runs it once per lane, after the Auth Worker's database
// exists and before the Gateways trust the Auth Worker. It uses remote D1 bindings, so no Worker
// is deployed for it.
//
//   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... \
//     node scripts/copy-wallet-accounts-to-auth.mjs --lane staging-testnet

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { copyWalletMethodsToAuth } from '@seams/host/auth-worker';
import { readBackendLane } from './deployment-targets.mjs';
import { isDirectInvocation } from '../packages/wallet-console-server-ts/scripts/d1-staging-config.mjs';
import {
  WALLET_REGIONS,
  requireAllocatedAuthWorker,
  requireAllocatedWalletRegions,
} from '../packages/wallet-console-server-ts/scripts/gateway-deployment-config.mjs';

/* The databases of a lane: each regional signer database, then the Auth Worker's. */
export function laneDatabases(lane) {
  if (lane.provisioning.kind !== 'provisioned') {
    throw new Error(`lane ${lane.id} is pending provisioning`);
  }
  const deployment = lane.provisioning.gatewayDeploymentConfig;
  const regions = requireAllocatedWalletRegions(deployment);
  const authWorker = requireAllocatedAuthWorker(deployment);
  return {
    signers: WALLET_REGIONS.map((region) => ({
      region,
      binding: `SIGNER_DB_${region}`,
      name: regions[region].signerD1.name,
      id: regions[region].signerD1.id,
    })),
    auth: { binding: 'AUTH_DB', name: authWorker.d1.name, id: authWorker.d1.id },
  };
}

/* Copies each storage namespace of each signer database. A report that is not complete fails. */
export async function copyLaneAccounts({ signers, auth }) {
  const results = [];
  for (const signer of signers) {
    const { results: rows } = await signer.database
      .prepare(
        `SELECT namespace FROM wallets UNION SELECT namespace FROM wallet_auth_methods
         ORDER BY namespace`,
      )
      .all();
    for (const { namespace } of rows) {
      const report = await copyWalletMethodsToAuth({
        source: signer.database,
        target: auth,
        namespace,
      });
      results.push({ region: signer.region, namespace, report });
    }
  }
  return { results, complete: results.every(({ report }) => report.complete) };
}

function requireEnvironment(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

async function main() {
  const { values } = parseArgs({ options: { lane: { type: 'string' } }, strict: true });
  if (!values.lane) throw new Error('--lane is required');
  const databases = laneDatabases(readBackendLane(values.lane));
  const accountId = requireEnvironment('CLOUDFLARE_ACCOUNT_ID');
  requireEnvironment('CLOUDFLARE_API_TOKEN');

  const directory = mkdtempSync(path.join(os.tmpdir(), 'seams-account-copy-'));
  const configPath = path.join(directory, 'wrangler.json');
  writeFileSync(
    configPath,
    JSON.stringify({
      name: 'seams-account-copy',
      account_id: accountId,
      compatibility_date: '2026-04-17',
      d1_databases: [...databases.signers, databases.auth].map((database) => ({
        binding: database.binding,
        database_name: database.name,
        database_id: database.id,
        remote: true,
      })),
    }),
  );
  // Wrangler is loaded here, so that the tests of the functions above need no Wrangler.
  const { getPlatformProxy } = await import('wrangler');
  const proxy = await getPlatformProxy({ configPath, persist: false, envFiles: [] });
  try {
    const outcome = await copyLaneAccounts({
      signers: databases.signers.map((signer) => ({
        region: signer.region,
        database: proxy.env[signer.binding],
      })),
      auth: proxy.env[databases.auth.binding],
    });
    process.stdout.write(`${JSON.stringify(outcome, null, 2)}\n`);
    if (!outcome.complete) process.exitCode = 1;
  } finally {
    await proxy.dispose();
    rmSync(directory, { recursive: true, force: true });
  }
}

if (isDirectInvocation(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}

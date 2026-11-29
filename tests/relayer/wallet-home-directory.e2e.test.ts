import { activateConsoleDeploymentFixture, fourRegionBinding } from '../helpers/tenantDeploymentFixtures';
import { verifyRegionalWalletDispatch } from './regional-wallet-dispatch.scenario';
import { registrationSessionLocator } from '../fixtures/tenant-deployment/registrationHomeAdmission';
import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  WalletHome,
  WalletHomeCatalog,
  WalletOwnershipKey,
} from '../../packages/wallet-console-server-ts/src/walletPlacement/home';
import { WalletHomeServiceClient } from '../../packages/wallet-console-server-ts/src/walletPlacement/serviceClient';
import { parseTenantRuntimeWriterV1 } from '../../packages/wallet-console-server-ts/src/tenantDeployment/resourceVerification';
import { ConsoleRegistrationHomeAdmission } from '../../packages/wallet-console-server-ts/src/walletPlacement/registrationAdmission';
import { parseWalletId } from '@seams/host/cloud-host';
import {
  WALLET_HOME_SERVICE_BASE_PATH,
  WALLET_HOME_SERVICE_ORIGIN,
} from '../../packages/wallet-console-server-ts/src/walletPlacement/service';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const accountId = '0123456789abcdef0123456789abcdef';
const homes = [
  WalletHome.parse({ region: 'US', accountId, databaseId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }),
  WalletHome.parse({
    region: 'WEUR',
    accountId,
    databaseId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  }),
  WalletHome.parse({
    region: 'APAC',
    accountId,
    databaseId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  }),
  WalletHome.parse({
    region: 'OC',
    accountId,
    databaseId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  }),
];

function walletKey(walletId: string, projectId = 'project'): WalletOwnershipKey {
  return WalletOwnershipKey.parse({
    namespace: 'shared',
    organizationId: 'owner',
    projectId,
    environmentId: 'project:dev',
    walletId,
  });
}

function worker(directory: string, name: string) {
  return {
    name,
    modules: true,
    modulesRoot: directory,
    scriptPath: path.join(directory, 'authority.js'),
    compatibilityDate: '2026-04-17',
    compatibilityFlags: ['nodejs_compat'],
    d1Databases: { CONSOLE_DB: 'wallet-directory' },
  };
}

function regionalWorker(directory: string, home: WalletHome) {
  return {
    name: `gateway-${home.region}`,
    modules: true,
    modulesRoot: directory,
    scriptPath: path.join(directory, 'regional.js'),
    compatibilityDate: '2026-04-17',
    compatibilityFlags: ['nodejs_compat'],
    d1Databases: { SIGNER_DB: `signer-${home.region}` },
    bindings: { HOME_JSON: JSON.stringify(home), CATALOG_JSON: JSON.stringify(homes) },
    serviceBindings: {
      CONSOLE: 'ingress-a',
      WALLET_GATEWAY_US: 'gateway-US',
      WALLET_GATEWAY_WEUR: 'gateway-WEUR',
      WALLET_GATEWAY_APAC: 'gateway-APAC',
      WALLET_GATEWAY_OC: 'gateway-OC',
    },
  };
}

function start(directory: string): Miniflare {
  const misdirected = regionalWorker(directory, homes[0]);
  const unavailable = regionalWorker(directory, homes[0]);
  return new Miniflare({
    host: '127.0.0.1',
    port: 0,
    d1Persist: path.join(directory, 'd1'),
    workers: [
      worker(directory, 'ingress-a'),
      worker(directory, 'ingress-b'),
      ...homes.map(regionalWorker.bind(undefined, directory)),
      {
        ...misdirected,
        name: 'gateway-directory-unavailable',
        serviceBindings: { ...misdirected.serviceBindings, CONSOLE: unavailableGateway },
      },
      {
        ...misdirected,
        name: 'gateway-misdirected',
        serviceBindings: {
          ...misdirected.serviceBindings,
          WALLET_GATEWAY_WEUR: 'gateway-APAC',
        },
      },
      {
        ...unavailable,
        name: 'gateway-unavailable',
        serviceBindings: {
          ...unavailable.serviceBindings,
          WALLET_GATEWAY_WEUR: unavailableGateway,
        },
      },
    ],
  });
}

async function unavailableGateway(): Promise<Response> {
  throw new Error('Injected regional service outage');
}

class MiniflareWalletHomeServiceBinding {
  readonly paths: string[] = [];
  private lostResponseOperation: 'reserve' | 'complete' | null = null;

  constructor(private readonly runtime: Miniflare) {}

  injectLostResponse(operation: 'reserve' | 'complete'): void {
    this.lostResponseOperation = operation;
  }

  async fetch(request: Request): Promise<Response> {
    this.paths.push(new URL(request.url).pathname);
    const service = await this.runtime.getWorker('ingress-b');
    const response = await service.fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: await request.text(),
    });
    if (
      this.lostResponseOperation &&
      new URL(request.url).pathname ===
        `${WALLET_HOME_SERVICE_BASE_PATH}/${this.lostResponseOperation}`
    ) {
      this.lostResponseOperation = null;
      return Response.json({ ok: false, code: 'injected_lost_response' }, { status: 503 });
    }
    return response;
  }
}

async function verifyRoutedRegistrationAdmission(runtime: Miniflare) {
  const observations = [];
  for (const outcome of ['reserved', 'cancelled'] as const) {
    const input = reservation(`routed-admission-${outcome}`, homes[0]);
    expect((await call(runtime, input)).status).toBe(200);
    const service = new MiniflareWalletHomeServiceBinding(runtime);
    const authority = new ConsoleRegistrationHomeAdmission({
      service,
      writer: parseTenantRuntimeWriterV1('gateway', homes[0].databaseId, {
        accountId: homes[0].accountId,
        databaseId: homes[0].databaseId,
      }),
      scope: input.wallet,
      environmentKey: 'test',
      localResource: homes[0],
      catalogJson: JSON.stringify(homes),
      ingressRegion: 'US',
    });
    const ceremonyId = input.registrationAllocation.ceremonyId;
    const assignment = await authority.findHome({ kind: 'ceremony', ceremonyId });
    expect(assignment?.state).toBe('reserved');
    if (outcome === 'cancelled') {
      expect((await call(runtime, await completion(input, 'cancelled'))).status).toBe(200);
    }
    const walletId = parseWalletId(input.wallet.walletId);
    if (!walletId.ok) throw new Error(walletId.error.message);
    const admitted = await authority.admitHome({ ceremonyId, walletId: walletId.value });
    // The routed observation precedes cancellation. Production local fences reject
    // a concurrent terminal decision; a new Console observation sees cancellation.
    expect(admitted.ok).toBe(true);
    expect(service.paths).toEqual([`${WALLET_HOME_SERVICE_BASE_PATH}/registration-home`]);
    const callsBeforeRetry = service.paths.length;
    const retried = await authority.admitHome({ ceremonyId, walletId: walletId.value });
    expect(retried.ok).toBe(outcome === 'reserved');
    expect(service.paths[callsBeforeRetry]).toBe(
      `${WALLET_HOME_SERVICE_BASE_PATH}/registration-home`,
    );
    observations.push({ outcome, admitted, retried, paths: service.paths });
  }
  return observations;
}

/** The next setup of an account takes the home that cancelled the one before, and no other does. */
async function verifyAccountSetupRestart(runtime: Miniflare): Promise<void> {
  const walletId = 'acct_restartABCDEFGHIJKLMNO';
  const first = reservation(walletId, homes[1]);
  const next = (name: string) => ({
    ...reservation(`${walletId}-${name}`, homes[0]),
    wallet: first.wallet,
    requestDigest: 'b'.repeat(64),
  });
  expect((await call(runtime, first)).status).toBe(200);

  // A setup that is not cancelled holds the wallet. The directory names it, and its home decides.
  const held = await call(runtime, next('second'));
  expect(held.status).toBe(409);
  expect(await held.json()).toMatchObject({
    code: 'wallet_conflict',
    assignment: {
      state: 'reserved',
      registrationAllocation: { ceremonyId: first.registrationAllocation.ceremonyId },
    },
  });
  // The passkey of an account can be claimed already. Its home reports the cancellation after it
  // committed it, so the claim needs no reconciliation.
  const database = await runtime.getD1Database('CONSOLE_DB', 'ingress-a');
  await database
    .prepare(
      `INSERT INTO wallet_passkey_claims
        (namespace, organization_id, project_id, environment_id, rp_id, credential_id, wallet_id)
       VALUES ('shared', 'owner', 'project', 'project:dev', 'localhost', 'account-passkey', ?)`,
    )
    .bind(walletId)
    .run();
  expect((await call(runtime, await completion(first, 'cancelled'))).status).toBe(200);

  const restarted = await call(runtime, next('second'));
  expect(restarted.status).toBe(200);
  expect(await restarted.json()).toMatchObject({
    disposition: 'reserved',
    assignment: {
      state: 'reserved',
      home: homes[1],
      ownershipGeneration: 2,
      registrationId: `register-${walletId}-second`,
      registrationAllocation: { ceremonyId: `wrc_${walletId}-second` },
    },
  });
  const replayed = await call(runtime, next('second'));
  expect(await replayed.json()).toMatchObject({ ok: true, disposition: 'reused' });
  // A late request of the first setup replaces nothing.
  const late = await call(runtime, first);
  expect(late.status).toBe(409);
  expect(await late.json()).toMatchObject({ code: 'registration_cancelled' });
  // Its operation stays used. Another request with it reserves nothing, also for another wallet.
  const changed = await call(runtime, { ...first, requestDigest: 'c'.repeat(64) });
  expect(changed.status).toBe(409);
  expect(await changed.json()).toMatchObject({ code: 'request_conflict' });
  const otherWallet = 'acct_otherABCDEFGHIJKLMNOPQ';
  const reused = await call(runtime, {
    ...reservation(otherWallet, homes[0]),
    registrationId: first.registrationId,
    requestDigest: 'c'.repeat(64),
  });
  expect(reused.status).toBe(409);
  expect(await reused.json()).toMatchObject({ code: 'request_conflict' });
  expect((await call(runtime, { action: 'find', wallet: walletKey(otherWallet) })).status).toBe(
    404,
  );
  // The cancelled ceremony names no home, and cannot complete the wallet.
  const old = await serviceCall(runtime, 'registration-home', {
    ceremonyId: first.registrationAllocation.ceremonyId,
  });
  expect(old.status).toBe(404);
  expect((await call(runtime, await completion(first, 'established'))).status).toBe(409);

  const second = { ...next('second'), home: homes[1] };
  expect((await call(runtime, await completion(second, 'established'))).status).toBe(200);
  // The wallet that a restart made is settled at the generation of that restart.
  const placement = await serviceCall(runtime, 'placement-status', { wallet: first.wallet });
  expect(await placement.json()).toMatchObject({ state: 'settled', generation: 2 });
  const third = await call(runtime, next('third'));
  expect(third.status).toBe(409);
  expect(await third.json()).toMatchObject({
    code: 'wallet_conflict',
    assignment: { state: 'established' },
  });

  // Only a restart changes the generation of a ceremony that did not move.
  await expect(
    database
      .prepare('UPDATE wallet_homes SET ownership_generation = 3 WHERE wallet_id = ?')
      .bind(walletId)
      .run(),
  ).rejects.toThrow('wallet placement transition requires its relocation');

  // A wallet with another kind of ID keeps its cancelled reservation.
  const named = reservation('named-wallet', homes[0]);
  expect((await call(runtime, named)).status).toBe(200);
  expect((await call(runtime, await completion(named, 'cancelled'))).status).toBe(200);
  const again = await call(runtime, {
    ...reservation('named-wallet-2', homes[0]),
    wallet: named.wallet,
  });
  expect(again.status).toBe(409);
}

function reservation(walletId: string, home: WalletHome, projectId = 'project') {
  return {
    action: 'reserve',
    allocation: 'provided',
    requestDigest: 'a'.repeat(64),
    wallet: walletKey(walletId, projectId),
    home,
    registrationId: `register-${walletId}`,
    registrationAllocation: {
      ceremonyId: `wrc_${walletId}`,
      preparationId: `regprep_${walletId}`,
      walletAuthorityId: `wallet-authority:${walletId}`,
      deviceId: `device:${walletId}`,
      walletAuthMethodId: `wallet-auth-method:${walletId}`,
    },
  };
}

async function completion(
  input: ReturnType<typeof reservation>,
  outcome: 'established' | 'cancelled',
) {
  return {
    action: 'complete',
    wallet: input.wallet,
    home: input.home,
    ceremonyId: input.registrationAllocation.ceremonyId,
    ...(outcome === 'established'
      ? { outcome, session: await registrationSessionLocator(input.wallet.walletId) }
      : { outcome }),
  };
}

async function call(runtime: Miniflare, body: unknown, loseReply = false, ingress = 'ingress-a') {
  const service = await runtime.getWorker(ingress);
  return service.fetch(`https://authority.test/${loseReply ? '?loseReply=1' : ''}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

async function serviceCall(
  runtime: Miniflare,
  operation: string,
  body: unknown,
): Promise<Response> {
  const service = await runtime.getWorker('ingress-b');
  return service.fetch(
    `${WALLET_HOME_SERVICE_ORIGIN}${WALLET_HOME_SERVICE_BASE_PATH}/${operation}`,
    {
      method: 'POST',
      body: JSON.stringify(body),
    },
  );
}

test('wallet homes are independent within a tenant and durable across competing registrations, travel and restart', async ({
  request,
}, testInfo) => {
  test.setTimeout(120_000);
  const directory = testInfo.outputPath('authority');
  await mkdir(directory, { recursive: true });
  await build({
    entryPoints: {
      authority: path.join(repoRoot, 'tests/fixtures/tenant-deployment/walletHomeAuthority.ts'),
      regional: path.join(repoRoot, 'tests/fixtures/tenant-deployment/regionalWalletGateway.ts'),
    },
    outdir: directory,
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    conditions: ['workerd', 'worker', 'browser'],
    external: ['node:*', 'cloudflare:*'],
    loader: { '.wasm': 'file' },
    tsconfig: path.join(repoRoot, 'packages/wallet-console-server-ts/tsconfig.json'),
    alias: process.env.SEAMS_WALLET_SERVER_CANDIDATE
      ? {
          '@seams/host/cloud-host': createRequire(
            path.resolve(process.env.SEAMS_WALLET_SERVER_CANDIDATE, 'package.json'),
          ).resolve('@seams/host/cloud-host'),
        }
      : {},
  });
  const migration = await readFile(
    path.join(
      repoRoot,
      'packages/wallet-console-server-ts/migrations/d1-console/0051_wallet_homes.sql',
    ),
    'utf8',
  );
  let runtime = start(directory);
  const observations = [];
  const appliedMigrations: Array<{ name: string; sha256: string }> = [];
  try {
    const database = await runtime.getD1Database('CONSOLE_DB', 'ingress-a');
    const migrationsDirectory = path.join(
      repoRoot,
      'packages/wallet-console-server-ts/migrations/d1-console',
    );
    for (const name of (await readdir(migrationsDirectory)).sort()) {
      if (!name.endsWith('.sql')) continue;
      const source = await readFile(path.join(migrationsDirectory, name), 'utf8');
      for (const sql of unstable_splitSqlQuery(source)) await database.prepare(sql).run();
      appliedMigrations.push({ name, sha256: createHash('sha256').update(source).digest('hex') });
    }
    await activateConsoleDeploymentFixture(
      database,
      await fourRegionBinding(Date.now(), 'test', {
        namespace: 'shared',
        organizationId: 'owner',
        projectId: 'project',
        environmentId: 'project:dev',
      }),
    );
    const missing = await request.post(String(await runtime.ready), {
      data: { action: 'find', wallet: walletKey('missing') },
    });
    expect(missing.status()).toBe(404);
    // The wallet of an account takes the method of the account, with its own ID.
    const accountReservation = reservation('acct_0123456789abcdefABCDEF', homes[0]);
    for (const walletAuthMethodId of [
      'passkey_0123456789abcdefABCDEF',
      'passkey_short',
      'other_0123456789abcdefABCDEF',
    ]) {
      const response = await call(runtime, {
        ...accountReservation,
        registrationAllocation: {
          ...accountReservation.registrationAllocation,
          walletAuthMethodId,
        },
      });
      if (walletAuthMethodId !== 'passkey_0123456789abcdefABCDEF') {
        expect(response.status).not.toBe(200);
        continue;
      }
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        ok: true,
        assignment: { registrationAllocation: { walletAuthMethodId } },
      });
    }
    await verifyAccountSetupRestart(runtime);
    for (const order of [
      [0, 1, 2],
      [2, 1, 0],
      [1, 2, 0],
    ]) {
      for (const regionIndex of order) {
        const home = homes[regionIndex];
        const data = reservation(`${order.join('')}-${home.region}`, home);
        const response = await call(runtime, data);
        expect(response.status).toBe(200);
        const outcome = await response.json();
        expect(outcome).toMatchObject({
          ok: true,
          disposition: 'reserved',
          assignment: { state: 'reserved', home },
        });
        observations.push({ stage: 'registration_order', order, outcome });
      }
    }
    const attempts = [];
    for (let index = 0; index < 12; index += 1) {
      attempts.push(
        call(
          runtime,
          reservation('traveller', homes[index % homes.length]),
          false,
          index % 2 ? 'ingress-a' : 'ingress-b',
        ),
      );
    }
    const outcomes = [];
    for (const response of await Promise.all(attempts)) {
      expect(response.status).toBe(200);
      outcomes.push(await response.json());
    }
    expect(outcomes.filter((outcome) => outcome.disposition === 'reserved')).toHaveLength(1);
    const assigned = outcomes[0].assignment;
    for (const outcome of outcomes) expect(outcome.assignment).toEqual(assigned);
    observations.push({ stage: 'competing_ingress', outcomes });

    const duplicateWallet = await call(runtime, {
      ...reservation('traveller', homes[0]),
      registrationId: 'different-registration',
    });
    expect(duplicateWallet.status).toBe(409);
    expect(await duplicateWallet.json()).toMatchObject({ code: 'wallet_conflict' });
    const duplicateOperation = await call(runtime, {
      ...reservation('another-wallet', homes[0]),
      registrationId: 'register-traveller',
    });
    expect(duplicateOperation.status).toBe(409);
    expect(await duplicateOperation.json()).toMatchObject({ code: 'registration_conflict' });
    expect(
      (await call(runtime, { action: 'find', wallet: walletKey('another-wallet') })).status,
    ).toBe(404);

    const changedRequest = await call(runtime, {
      ...reservation('traveller', homes[1]),
      requestDigest: 'b'.repeat(64),
    });
    expect(changedRequest.status).toBe(409);
    expect(await changedRequest.json()).toMatchObject({
      code: 'request_conflict',
      assignment: assigned,
    });
    const invalidDigest = await call(runtime, {
      ...reservation('invalid-digest', homes[1]),
      requestDigest: 'not-a-digest',
    });
    expect(invalidDigest.status).toBe(400);
    const unknownResource = await call(runtime, {
      ...reservation('unadmitted-resource', homes[1]),
      home: WalletHome.parse({
        region: 'WEUR',
        accountId,
        databaseId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      }),
    });
    expect(unknownResource.status).toBe(400);
    expect(await unknownResource.json()).toMatchObject({ code: 'invalid_input' });
    expect(
      (await call(runtime, { action: 'find', wallet: walletKey('unadmitted-resource') })).status,
    ).toBe(404);
    const ingress = await runtime.getWorker('ingress-a');
    const baselineLocation = await ingress.fetch('https://authority.test/', {
      method: 'POST',
      body: JSON.stringify({ action: 'select' }),
    });
    const spoofedLocation = await ingress.fetch('https://authority.test/', {
      method: 'POST',
      headers: { 'x-seams-home-region': 'APAC' },
      body: JSON.stringify({ action: 'select', region: 'APAC' }),
    });
    expect(await spoofedLocation.json()).toEqual(await baselineLocation.json());

    const serviceReservation = {
      ...reservation('service-wallet', homes[2]),
      ingressRegion: 'US',
    };
    const serviceFirst = await serviceCall(runtime, 'reserve', serviceReservation);
    expect(serviceFirst.status).toBe(200);
    expect(await serviceFirst.json()).toMatchObject({
      disposition: 'reserved',
      assignment: { home: homes[0] },
    });
    const crossScope = await serviceCall(runtime, 'reserve', {
      ...serviceReservation,
      wallet: walletKey('cross-scope', 'another-project'),
    });
    expect(crossScope.status).toBe(403);
    expect(await crossScope.json()).toMatchObject({ code: 'scope_conflict' });
    const pauseTime = Date.now();
    await database
      .prepare(
        `INSERT INTO tenant_deployment_cutovers
         (operation_id, deployment_lane, state_kind, state_json, record_revision,
          created_at_ms, updated_at_ms) VALUES (?1, ?2, ?3, ?4, 1, ?5, ?5)`,
      )
      .bind('pause-wallet-registration', 'test', 'ready', '{}', pauseTime)
      .run();
    const pausedService = await serviceCall(runtime, 'reserve', {
      ...reservation('paused-service', homes[0]),
      ingressRegion: 'US',
    });
    expect(pausedService.status).toBe(503);
    expect(await pausedService.json()).toMatchObject({ code: 'registration_paused' });
    const pausedRetry = await serviceCall(runtime, 'reserve', serviceReservation);
    expect(pausedRetry.status).toBe(503);
    expect(await pausedRetry.json()).toMatchObject({ code: 'registration_paused' });
    await database
      .prepare('DELETE FROM tenant_deployment_cutovers WHERE operation_id = ?1')
      .bind('pause-wallet-registration')
      .run();
    const serviceRetry = await serviceCall(runtime, 'reserve', {
      ...serviceReservation,
      ingressRegion: 'APAC',
      home: homes[2],
    });
    expect(serviceRetry.status).toBe(200);
    expect(await serviceRetry.json()).toMatchObject({
      disposition: 'reused',
      assignment: { home: homes[0] },
    });
    expect(
      (
        await serviceCall(runtime, 'complete', {
          ...(await completion(serviceReservation, 'established')),
          home: homes[2],
        })
      ).status,
    ).toBe(403);
    const serviceCompleted = await serviceCall(runtime, 'complete', {
      ...(await completion(serviceReservation, 'established')),
      home: homes[0],
    });
    expect(serviceCompleted.status).toBe(200);
    expect(await serviceCompleted.json()).toMatchObject({
      assignment: { state: 'established', home: homes[0] },
    });
    const byCeremony = await serviceCall(runtime, 'registration-home', {
      ceremonyId: 'wrc_service-wallet',
    });
    expect(byCeremony.status).toBe(200);
    expect(await byCeremony.json()).toMatchObject({
      assignment: { wallet: { walletId: 'service-wallet' }, home: homes[0] },
    });
    const clientBinding = new MiniflareWalletHomeServiceBinding(runtime);
    const serviceClient = new WalletHomeServiceClient(
      clientBinding,
      parseTenantRuntimeWriterV1('gateway', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', {
        accountId: homes[0].accountId,
        databaseId: homes[0].databaseId,
      }),
      {
        namespace: 'shared',
        organizationId: 'owner',
        projectId: 'project',
        environmentId: 'project:dev',
      },
      WalletHomeCatalog.parse(homes),
    );
    const clientInput = reservation('service-client', homes[2]);
    const clientReserved = await serviceClient.reserve({
      allocation: 'provided',
      wallet: clientInput.wallet,
      ingressRegion: 'APAC',
      registrationId: clientInput.registrationId,
      requestDigest: clientInput.requestDigest,
      proposedRegistrationAllocation: clientInput.registrationAllocation,
    });
    expect(clientReserved).toMatchObject({ ok: true, disposition: 'reserved' });
    if (!clientReserved.ok) throw new Error('Service client did not reserve a wallet');
    expect(clientReserved.assignment.home.matches(homes[2])).toBe(true);
    expect((await serviceClient.find(clientInput.wallet))?.wallet.matches(clientInput.wallet)).toBe(
      true,
    );
    expect(await serviceClient.find(walletKey('unknown-client-wallet'))).toBeNull();
    await expect(
      serviceClient.find(walletKey('service-client', 'other-project')),
    ).rejects.toMatchObject({ code: 'scope_conflict' });
    expect(
      (
        await serviceClient.resolveRegistrationHome(clientInput.registrationAllocation.ceremonyId)
      )?.assignment.home.matches(homes[2]),
    ).toBe(true);
    const homeClient = new WalletHomeServiceClient(
      clientBinding,
      parseTenantRuntimeWriterV1('gateway', homes[2].databaseId, {
        accountId: homes[2].accountId,
        databaseId: homes[2].databaseId,
      }),
      {
        namespace: 'shared',
        organizationId: 'owner',
        projectId: 'project',
        environmentId: 'project:dev',
      },
      WalletHomeCatalog.parse(homes),
    );
    const clientCompletion = {
      wallet: clientInput.wallet,
      home: homes[2],
      ceremonyId: clientInput.registrationAllocation.ceremonyId,
      outcome: 'established' as const,
      session: await registrationSessionLocator(clientInput.wallet.walletId),
    };
    clientBinding.injectLostResponse('complete');
    await expect(homeClient.complete(clientCompletion)).rejects.toThrow(
      'Wallet home completion failed: HTTP 503',
    );
    const committedWithoutReply = await homeClient.find(clientInput.wallet);
    expect(committedWithoutReply?.state).toBe('established');
    const projectionAfterLostReply = await database
      .prepare('SELECT * FROM wallet_index WHERE id = ?')
      .bind(clientInput.wallet.walletId)
      .first();
    expect(projectionAfterLostReply).toMatchObject({
      namespace: clientInput.wallet.namespace,
      org_id: clientInput.wallet.organizationId,
      project_id: clientInput.wallet.projectId,
      environment_id: clientInput.wallet.environmentId,
      id: clientInput.wallet.walletId,
      address: clientInput.wallet.walletId,
      status: 'ACTIVE',
      balance_minor: 0,
    });
    await database
      .prepare("UPDATE wallet_index SET status = 'FROZEN', balance_minor = 42 WHERE id = ?")
      .bind(clientInput.wallet.walletId)
      .run();
    const clientCompleted = await homeClient.complete(clientCompletion);
    expect(clientCompleted).toEqual(committedWithoutReply);
    const projectionAfterReplay = await database
      .prepare('SELECT * FROM wallet_index WHERE id = ?')
      .bind(clientInput.wallet.walletId)
      .first();
    expect(projectionAfterReplay).toEqual({
      ...projectionAfterLostReply,
      status: 'FROZEN',
      balance_minor: 42,
    });
    await expect(
      homeClient.complete({ ...clientCompletion, ceremonyId: 'wrc_wrong-completion' }),
    ).rejects.toMatchObject({ code: 'home_conflict' });
    await expect(
      homeClient.complete({
        wallet: clientCompletion.wallet,
        home: clientCompletion.home,
        ceremonyId: clientCompletion.ceremonyId,
        outcome: 'cancelled',
      }),
    ).rejects.toMatchObject({ code: 'home_conflict' });
    expect(clientCompleted.state).toBe('established');
    observations.push({ stage: 'service_client_roundtrip', assignment: clientCompleted });
    const projectionFailure = reservation('projection-rollback', homes[2]);
    expect((await call(runtime, projectionFailure)).status).toBe(200);
    const projectionCompletion = {
      wallet: projectionFailure.wallet,
      home: homes[2],
      ceremonyId: projectionFailure.registrationAllocation.ceremonyId,
      outcome: 'established' as const,
      session: await registrationSessionLocator(projectionFailure.wallet.walletId),
    };
    const foreignSession = await registrationSessionLocator(serviceReservation.wallet.walletId);
    await expect(
      homeClient.complete({
        ...projectionCompletion,
        session: { ...projectionCompletion.session, digest: foreignSession.digest },
      }),
    ).rejects.toMatchObject({ code: 'home_conflict' });
    expect((await homeClient.find(projectionFailure.wallet))?.state).toBe('reserved');
    await database
      .prepare(
        `CREATE TRIGGER reject_registration_projection BEFORE INSERT ON wallet_index
         WHEN NEW.id = 'projection-rollback'
         BEGIN SELECT RAISE(ABORT, 'Injected projection failure'); END`,
      )
      .run();
    await expect(homeClient.complete(projectionCompletion)).rejects.toThrow();
    expect((await homeClient.find(projectionFailure.wallet))?.state).toBe('reserved');
    expect(
      await database
        .prepare('SELECT wallet_id FROM wallet_session_locators WHERE digest = ?')
        .bind(projectionCompletion.session.digest)
        .first(),
    ).toBeNull();
    expect(
      await database
        .prepare('SELECT id FROM wallet_index WHERE id = ?')
        .bind(projectionFailure.wallet.walletId)
        .first(),
    ).toBeNull();
    await database.prepare('DROP TRIGGER reject_registration_projection').run();
    const projectionRecovered = await homeClient.complete(projectionCompletion);
    expect(projectionRecovered.state).toBe('established');
    const publishedSession = await database
      .prepare('SELECT wallet_id, expires_at_ms FROM wallet_session_locators WHERE digest = ?')
      .bind(projectionCompletion.session.digest)
      .first();
    expect(publishedSession).toEqual({
      wallet_id: projectionFailure.wallet.walletId,
      expires_at_ms: projectionCompletion.session.expiresAtMs,
    });
    await expect(
      homeClient.complete({
        ...projectionCompletion,
        session: {
          ...projectionCompletion.session,
          expiresAtMs: projectionCompletion.session.expiresAtMs + 1,
        },
      }),
    ).rejects.toMatchObject({ code: 'home_conflict' });
    const originalAfterConflict = await homeClient.find(projectionFailure.wallet);
    expect(originalAfterConflict).toEqual(projectionRecovered);
    observations.push({
      stage: 'atomic_session_home_completion',
      foreignSessionCannotCompleteHome: true,
      projectionFailureRollsBackSession: true,
      retryPublishesOriginalSession: true,
      changedExpiryRejected: true,
      publishedSession,
    });
    const recoveredProjection = await database
      .prepare('SELECT created_at_ms, updated_at_ms FROM wallet_index WHERE id = ?')
      .bind(projectionFailure.wallet.walletId)
      .first();
    if (projectionRecovered.state !== 'established') throw new Error('Completion did not recover');
    expect(recoveredProjection).toEqual({
      created_at_ms: projectionRecovered.completedAtMs,
      updated_at_ms: projectionRecovered.completedAtMs,
    });
    observations.push({
      stage: 'atomic_home_and_projection',
      projectionAfterLostReply,
      projectionAfterReplay,
      failedProjectionRolledBackHome: true,
      recoveredProjection,
    });
    const firstCandidate = reservation('client-loss-a', homes[1]);
    const nextCandidate = reservation('client-loss-b', homes[0]);
    const lostRequest = {
      allocation: 'server_allocated' as const,
      candidate: firstCandidate.wallet,
      ingressRegion: 'WEUR' as const,
      registrationId: firstCandidate.registrationId,
      requestDigest: firstCandidate.requestDigest,
      proposedRegistrationAllocation: firstCandidate.registrationAllocation,
    };
    clientBinding.injectLostResponse('reserve');
    await expect(serviceClient.reserve(lostRequest)).rejects.toThrow(
      'Wallet home reservation failed: HTTP 503',
    );
    const replayedReservation = await serviceClient.reserve({
      ...lostRequest,
      candidate: nextCandidate.wallet,
      ingressRegion: 'US',
      proposedRegistrationAllocation: nextCandidate.registrationAllocation,
    });
    expect(replayedReservation).toMatchObject({ ok: true, disposition: 'reused' });
    if (!replayedReservation.ok) throw new Error('Lost response did not replay the reservation');
    expect(replayedReservation.assignment.wallet.matches(firstCandidate.wallet)).toBe(true);
    expect(replayedReservation.assignment.home.matches(homes[1])).toBe(true);
    expect(replayedReservation.assignment.registrationAllocation).toEqual(
      firstCandidate.registrationAllocation,
    );
    observations.push({
      stage: 'service_client_lost_reply',
      assignment: replayedReservation.assignment,
    });
    const duplicateCeremony = await call(runtime, {
      ...reservation('ceremony-collision', homes[1]),
      registrationAllocation: {
        ...reservation('ceremony-collision', homes[1]).registrationAllocation,
        ceremonyId: 'wrc_service-wallet',
      },
    });
    expect(duplicateCeremony.status).toBe(409);
    expect(await duplicateCeremony.json()).toMatchObject({ code: 'ceremony_conflict' });
    expect(
      (await call(runtime, { action: 'find', wallet: walletKey('ceremony-collision') })).status,
    ).toBe(404);
    observations.push({ stage: 'service_admission', walletId: 'service-wallet', home: homes[0] });

    const allocations = [];
    for (let index = 0; index < 9; index += 1) {
      allocations.push(
        call(
          runtime,
          {
            ...reservation(`candidate-${index}`, homes[index % homes.length]),
            allocation: 'server_allocated',
            registrationId: 'one-server-registration',
          },
          false,
          index % 2 ? 'ingress-a' : 'ingress-b',
        ),
      );
    }
    const allocatedOutcomes = [];
    for (const response of await Promise.all(allocations)) {
      expect(response.status).toBe(200);
      allocatedOutcomes.push(await response.json());
    }
    const allocated = allocatedOutcomes[0].assignment;
    expect(allocated.registrationAllocation.ceremonyId).toMatch(/^wrc_candidate-\d$/u);
    expect(allocatedOutcomes.filter((outcome) => outcome.disposition === 'reserved')).toHaveLength(
      1,
    );
    for (const outcome of allocatedOutcomes) expect(outcome.assignment).toEqual(allocated);
    observations.push({ stage: 'server_allocation_race', outcomes: allocatedOutcomes });
    const changedAllocation = await call(runtime, {
      ...reservation(allocated.wallet.walletId, homes[0]),
      registrationId: 'one-server-registration',
    });
    expect(changedAllocation.status).toBe(409);
    expect(await changedAllocation.json()).toMatchObject({ code: 'request_conflict' });
    const generatedCollision = await call(runtime, {
      ...reservation('traveller', homes[0]),
      allocation: 'server_allocated',
      registrationId: 'allocation-after-collision',
    });
    expect(generatedCollision.status).toBe(409);
    expect(await generatedCollision.json()).toMatchObject({ code: 'wallet_conflict' });
    const generatedRetry = await call(
      runtime,
      {
        ...reservation('collision-replacement', homes[0]),
        allocation: 'server_allocated',
        registrationId: 'allocation-after-collision',
      },
      true,
    );
    expect(generatedRetry.status).toBe(503);

    const interrupted = reservation('lost-reply', homes[1]);
    expect((await call(runtime, interrupted, true)).status).toBe(503);
    await runtime.dispose();
    runtime = start(directory);
    const generatedAfterRestart = await call(runtime, {
      ...reservation('discarded-new-candidate', homes[2]),
      allocation: 'server_allocated',
      registrationId: 'allocation-after-collision',
    });
    expect(await generatedAfterRestart.json()).toMatchObject({
      ok: true,
      disposition: 'reused',
      assignment: { wallet: { walletId: 'collision-replacement' }, home: homes[0] },
    });
    const retry = await call(runtime, reservation('lost-reply', homes[2]));
    expect(await retry.json()).toMatchObject({
      ok: true,
      disposition: 'reused',
      assignment: {
        home: homes[1],
        registrationAllocation: interrupted.registrationAllocation,
      },
    });
    const wrongCompletion = await call(runtime, {
      ...(await completion(interrupted, 'established')),
      ceremonyId: 'wrc_other-registration',
    });
    expect(wrongCompletion.status).toBe(409);
    expect(
      await (await call(runtime, { action: 'find', wallet: interrupted.wallet })).json(),
    ).toMatchObject({ state: 'reserved' });
    const completed = await call(runtime, await completion(interrupted, 'established'));
    const established = await completed.json();
    expect(completed.status).toBe(200);
    expect(established.state).toBe('established');
    expect(
      await (await call(runtime, await completion(interrupted, 'established'))).json(),
    ).toEqual(established);
    expect((await call(runtime, await completion(interrupted, 'cancelled'))).status).toBe(409);
    expect(
      (
        await call(runtime, {
          ...(await completion(interrupted, 'established')),
          home: homes[2],
        })
      ).status,
    ).toBe(409);
    observations.push({ stage: 'reply_loss_restart_completion', assignment: established });

    const cancelledInput = reservation('cancelled', homes[0]);
    await call(runtime, cancelledInput);
    expect((await call(runtime, await completion(cancelledInput, 'cancelled'))).status).toBe(200);
    expect((await call(runtime, await completion(cancelledInput, 'established'))).status).toBe(409);
    const cancelledRetry = await call(runtime, reservation('cancelled', homes[2]));
    expect(cancelledRetry.status).toBe(409);
    expect(await cancelledRetry.json()).toMatchObject({
      code: 'registration_cancelled',
      assignment: { state: 'cancelled', home: homes[0] },
    });
    const cancelledCeremony = await serviceCall(runtime, 'registration-home', {
      ceremonyId: 'wrc_cancelled',
    });
    expect(cancelledCeremony.status).toBe(200);
    expect(await cancelledCeremony.json()).toMatchObject({ assignment: { state: 'cancelled' } });
    const foreignProject = reservation('lost-reply', homes[2], 'separate-project');
    const foreignProjectWithCeremony = {
      ...foreignProject,
      registrationAllocation: {
        ...foreignProject.registrationAllocation,
        ceremonyId: 'wrc_lost-reply-foreign',
      },
    };
    expect(await (await call(runtime, foreignProjectWithCeremony)).json()).toMatchObject({
      disposition: 'reserved',
      assignment: { home: homes[2] },
    });
    const foreignCeremony = await serviceCall(runtime, 'registration-home', {
      ceremonyId: 'wrc_lost-reply-foreign',
    });
    expect(foreignCeremony.status).toBe(404);

    const persisted = await runtime.getD1Database('CONSOLE_DB', 'ingress-a');
    for (const sql of [
      "UPDATE wallet_homes SET region = 'US' WHERE wallet_id = 'lost-reply' AND project_id = 'project'",
      "DELETE FROM wallet_homes WHERE wallet_id = 'lost-reply'",
      "UPDATE wallet_homes SET request_digest = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', state = 'established', completed_at_ms = reserved_at_ms WHERE wallet_id = 'traveller'",
      "UPDATE wallet_homes SET ceremony_id = 'wrc_replaced' WHERE wallet_id = 'traveller'",
      "INSERT OR REPLACE INTO wallet_homes SELECT * FROM wallet_homes WHERE wallet_id = 'lost-reply'",
      `INSERT OR REPLACE INTO wallet_homes
       (namespace, organization_id, project_id, environment_id, wallet_id, registration_id,
        request_digest, allocation, ceremony_id, preparation_id, wallet_authority_id,
        device_id, wallet_auth_method_id, region, account_id, database_id, state,
        reserved_at_ms, completed_at_ms)
       SELECT namespace, organization_id, project_id, environment_id,
              'ceremony-replacement', 'register-ceremony-replacement', request_digest,
              allocation, ceremony_id, preparation_id, wallet_authority_id, device_id,
              wallet_auth_method_id, region, account_id, database_id, state,
              reserved_at_ms, completed_at_ms
         FROM wallet_homes WHERE wallet_id = 'service-wallet'`,
    ])
      await expect(persisted.prepare(sql).run()).rejects.toThrow(
        /wallet (home identity is immutable|identity is immutable|placement transition requires its relocation|registration transition is invalid)/,
      );
    expect(
      await (await call(runtime, { action: 'find', wallet: interrupted.wallet })).json(),
    ).toEqual(established);
    expect(
      await (await call(runtime, { action: 'find', wallet: walletKey('traveller') })).json(),
    ).toEqual(assigned);
    const rows = await persisted
      .prepare('SELECT * FROM wallet_homes ORDER BY project_id, wallet_id')
      .all();
    expect(rows.results).toHaveLength(22);
    const admissionObservations = [];
    for (const home of homes) {
      const setup = {
        action: 'admit',
        operationId: `gateway-admission-${home.region}`,
        region: home.region,
        localRegion: home.region,
        origin: 'https://wallet.test',
      };
      expect((await call(runtime, setup, true)).status).toBe(503);
      const competing = await Promise.all([
        call(runtime, setup, false, 'ingress-a'),
        call(runtime, setup, false, 'ingress-b'),
      ]);
      const first = await competing[0].json();
      const second = await competing[1].json();
      expect(first.ok).toBe(true);
      expect(second).toEqual(first);
      const otherHome = homes.find((candidate) => candidate.region !== home.region);
      if (!otherHome) throw new Error('Another region is required');
      const travelled = await (await call(runtime, { ...setup, region: otherHome.region })).json();
      expect(travelled).toEqual(first);
      const wrongResource = await (
        await call(runtime, { ...setup, region: otherHome.region, localRegion: otherHome.region })
      ).json();
      expect(wrongResource).toMatchObject({ ok: false, code: 'registration_home_unavailable' });
      const changedRequest = await (
        await call(runtime, { ...setup, origin: 'https://changed.test' })
      ).json();
      expect(changedRequest).toMatchObject({ ok: false, code: 'request_conflict' });
      const persistedHome = await (
        await call(runtime, { action: 'find', wallet: walletKey(first.reservation.walletId) })
      ).json();
      expect(persistedHome).toMatchObject({
        home,
        registrationAllocation: {
          ceremonyId: first.reservation.ceremonyId,
          preparationId: first.reservation.preparationId,
        },
      });
      const lifecycle = {
        action: 'registration-lifecycle',
        region: home.region,
        localRegion: home.region,
        ceremonyId: first.reservation.ceremonyId,
        walletId: first.reservation.walletId,
      };
      expect((await call(runtime, { ...lifecycle, operation: { kind: 'assert' } })).status).toBe(
        200,
      );
      expect(
        (
          await call(runtime, {
            ...lifecycle,
            localRegion: otherHome.region,
            operation: { kind: 'assert' },
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await call(runtime, {
            ...lifecycle,
            walletId: 'another-wallet',
            operation: { kind: 'complete', outcome: 'established' },
          })
        ).status,
      ).toBe(409);
      const outcome = home.region === 'APAC' ? 'cancelled' : 'established';
      const terminal = { ...lifecycle, operation: { kind: 'complete', outcome } };
      expect((await call(runtime, terminal, true)).status).toBe(503);
      expect((await call(runtime, terminal)).status).toBe(200);
      const afterTerminal = await (await call(runtime, setup)).json();
      const lateContinuation = await call(runtime, { ...lifecycle, operation: { kind: 'assert' } });
      if (outcome === 'cancelled') {
        expect(afterTerminal).toMatchObject({ ok: false, code: 'registration_cancelled' });
        expect(lateContinuation.status).toBe(409);
        expect(
          await persisted
            .prepare('SELECT id FROM wallet_index WHERE id = ?')
            .bind(first.reservation.walletId)
            .first(),
        ).toBeNull();
      } else {
        expect(afterTerminal).toEqual({ ...first, lifecycle: 'established' });
        expect(lateContinuation.status).toBe(200);
      }
      expect(
        (
          await call(runtime, {
            ...lifecycle,
            operation: {
              kind: 'complete',
              outcome: outcome === 'cancelled' ? 'established' : 'cancelled',
            },
          })
        ).status,
      ).toBe(409);
      admissionObservations.push({
        home,
        first,
        second,
        travelled,
        wrongResource,
        changedRequest,
        persistedHome,
        terminalOutcome: outcome,
        afterTerminal,
        terminalLostReplyReconciled: true,
        lateContinuationStatus: lateContinuation.status,
      });
    }
    const admissionRows = await persisted
      .prepare(
        "SELECT * FROM wallet_homes WHERE registration_id LIKE 'gateway-admission-%' ORDER BY region",
      )
      .all();
    expect(admissionRows.results).toHaveLength(homes.length);
    const regionalDispatch = await verifyRegionalWalletDispatch(runtime, homes);
    const routedRegistrationAdmission = await verifyRoutedRegistrationAdmission(runtime);
    const receipt = {
      regionalDispatch,
      routedRegistrationAdmission,
      kind: 'wallet_home_directory_e2e_v1',
      observations,
      admissionObservations,
      admissionRows: admissionRows.results,
      rows: rows.results,
      migrationSha256: createHash('sha256').update(migration).digest('hex'),
      appliedMigrations,
      workerSha256: createHash('sha256')
        .update(await readFile(path.join(directory, 'authority.js')))
        .digest('hex'),
      regionalWorkerSha256: createHash('sha256')
        .update(await readFile(path.join(directory, 'regional.js')))
        .digest('hex'),
      topology: 'two Worker transports sharing persistent local D1',
      hostedRoutingVerified: false,
      regionalLatencyMeasured: false,
    };
    const evidencePath = testInfo.outputPath('wallet-home-evidence.json');
    await writeFile(evidencePath, JSON.stringify(receipt, null, 2) + '\n');
    await testInfo.attach('wallet-home-evidence', {
      path: evidencePath,
      contentType: 'application/json',
    });
  } finally {
    await runtime.dispose();
  }
});

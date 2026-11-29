import { expect, test } from '@playwright/test';
import { ConsoleRegistrationHomeAdmission } from '../../packages/wallet-console-server-ts/src/walletPlacement/registrationAdmission';
import { ConsoleRegistrationSetupDispatcher } from '../../packages/wallet-console-server-ts/src/walletPlacement/regionalDispatch';
import { parseTenantRuntimeWriterV1 } from '../../packages/wallet-console-server-ts/src/tenantDeployment/resourceVerification';

// A setup of an account that holds the wallet. Only the home of that setup decides about it, so
// another region forwards the new setup there.

const ACCOUNT = '0123456789abcdef0123456789abcdef';
const SCOPE = {
  namespace: 'shared',
  organizationId: 'owner',
  projectId: 'project',
  environmentId: 'project:dev',
};
const home = (region: string, digit: string) => ({
  region,
  accountId: ACCOUNT,
  databaseId: '00000000-0000-4000-8000-000000000000'.replaceAll('0', digit),
});
const HOMES = [home('US', 'a'), home('WEUR', 'b'), home('APAC', 'c'), home('OC', 'd')];
const WALLET_ID = 'acct_0123456789abcdefABCDEF';
const CEREMONY = 'wrc_unfinished';

function setupInput(walletId: string) {
  return {
    request: {
      completion: 'wallet_session',
      registrationOperationId: 'wreg_second',
      wallet: { kind: 'provided', walletId },
      signerSelection: {},
      authMethod: { kind: 'passkey', rpId: 'localhost' },
    },
    orgId: 'owner',
    expectedOrigin: 'https://app.example.test',
    runtimePolicyScope: {
      orgId: 'owner',
      projectId: 'project',
      envId: 'dev',
      signingRootVersion: 'v1',
    },
  } as never;
}

function gateway(local: (typeof HOMES)[number], assignment: object) {
  const held = {
    ownershipGeneration: 1,
    registrationId: 'wreg_first',
    requestDigest: 'a'.repeat(64),
    allocation: 'provided',
    reservedAtMs: 1_700_000_000_000,
    state: 'reserved',
    home: HOMES[1],
    registrationAllocation: {
      ceremonyId: CEREMONY,
      preparationId: 'regprep_unfinished',
      walletAuthorityId: 'wallet-authority:unfinished',
      deviceId: 'device:unfinished',
      walletAuthMethodId: 'passkey_0123456789abcdefABCDEF',
    },
    ...assignment,
  };
  const resource = { accountId: local.accountId, databaseId: local.databaseId };
  const paths: string[] = [];
  const authority = new ConsoleRegistrationHomeAdmission({
    service: {
      fetch: async (request) => {
        paths.push(new URL(request.url).pathname.split('/').at(-1) ?? '');
        const refusal = { ok: false, code: 'wallet_conflict', assignment: held };
        return Response.json(refusal, { status: 409 });
      },
    },
    writer: parseTenantRuntimeWriterV1('gateway', resource.databaseId, resource),
    scope: SCOPE,
    environmentKey: 'dev',
    localResource: resource,
    catalogJson: JSON.stringify(HOMES),
    ingressRegion: 'US',
  });
  const forwarded: string[] = [];
  const transport = {
    forward: async (target: { region: string }) => {
      forwarded.push(target.region);
      return Response.json({ ok: true, forwarded: true });
    },
  };
  const dispatcher = new ConsoleRegistrationSetupDispatcher(
    authority,
    transport as never,
    new Request('https://gateway.example.test/wallets/register/setup', { method: 'POST' }),
  );
  return { authority, dispatcher, forwarded, paths };
}

const ACCOUNT_WALLET = { wallet: { ...SCOPE, walletId: WALLET_ID } };

test('the home of an unfinished setup gets it, to cancel it and to reserve again', async () => {
  const { authority, dispatcher, forwarded, paths } = gateway(HOMES[1], ACCOUNT_WALLET);
  const input = setupInput(WALLET_ID);
  expect(await dispatcher.dispatch(input)).toBeNull();
  expect(await authority.reserve(input)).toEqual({
    ok: false,
    code: 'wallet_conflict',
    message: 'Registration reservation was rejected',
    unfinished: { walletId: WALLET_ID, ceremonyId: CEREMONY, ownershipGeneration: 1 },
  });
  expect(forwarded).toEqual([]);
  // One answer serves the request. After a completion the directory is asked again.
  expect(paths).toEqual(['reserve']);
  await authority
    .complete({ walletId: WALLET_ID, ceremonyId: CEREMONY, outcome: 'cancelled' } as never)
    .catch(() => {});
  await authority.reserve(input);
  expect(paths).toEqual(['reserve', 'complete', 'reserve']);
});

test('another region forwards the new setup to that home', async () => {
  const { dispatcher, forwarded } = gateway(HOMES[0], ACCOUNT_WALLET);
  expect(await dispatcher.dispatch(setupInput(WALLET_ID))).toMatchObject({
    status: 200,
    body: { forwarded: true },
  });
  expect(forwarded).toEqual(['WEUR']);
});

for (const [name, walletId, assignment] of [
  ['a wallet that exists', WALLET_ID, { state: 'established', completedAtMs: 1_700_000_000_001 }],
  ['a wallet of no account', 'brave-fox-abc234', {}],
] as const) {
  test(`${name} is a conflict, and the answer names no setup`, async () => {
    const { dispatcher, forwarded } = gateway(HOMES[1], {
      wallet: { ...SCOPE, walletId },
      ...assignment,
    });
    expect(await dispatcher.dispatch(setupInput(walletId))).toEqual({
      status: 409,
      body: {
        ok: false,
        code: 'wallet_conflict',
        message: 'Registration reservation was rejected',
      },
    });
    expect(forwarded).toEqual([]);
  });
}

import { expect, test } from '@playwright/test';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { assertTrustedSigningKey, isAuthWorkerKeySet } from '../../scripts/deploy-backend.mjs';
import { accountOrigin } from '../../scripts/account-frame.mjs';
import { finishWalletHost, walletHostChecks } from '../../scripts/deploy-surface.mjs';
import { readBackendLane } from '../../scripts/deployment-targets.mjs';
import { parseGatewayDeploymentResources } from '../../packages/wallet-console-server-ts/scripts/gateway-deployment-config.mjs';
import {
  buildAuthWorkerConfig,
  buildWorkerVars,
} from '../../packages/wallet-console-server-ts/scripts/render-d1-gateway-config.mjs';

// The accounts of a lane are one switch: the account frame, the Gateway pin of the Wallet document,
// the trust of the Gateways and the account origin of the lane's pages are on together, or nothing
// of a wallet changes.

process.env.CLOUDFLARE_ACCOUNT_ID ||= 'a'.repeat(32);

const FRAME_SCRIPT = '/account/account-frame.js';
const hostRoot = path.dirname(createRequire(import.meta.url).resolve('@seams/host/package.json'));
const walletRoot = path.dirname(
  createRequire(import.meta.url).resolve('@seams/mpc-wallet/package.json'),
);

/** A signing key of an Auth Worker, with the public key that the Gateways would trust. */
function signingKey() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { kty, crv, x, y, d } = privateKey.export({ format: 'jwk' });
  const kid = createHash('sha256').update(JSON.stringify({ crv, kty, x, y })).digest('base64url');
  return {
    privateJwk: JSON.stringify({ kty, crv, x, y, d }),
    publicJwk: { kty, crv, x, y, kid, alg: 'ES256', use: 'sig' },
  };
}

const KEY = signingKey();
const ACCOUNTS_ON = { kind: 'on', trustedKeys: [KEY.publicJwk] };

/** The staging lane with the accounts that the test gives it, and with no former Gateway host. */
function stagingLane(accounts: object) {
  const lane = structuredClone(readBackendLane('staging-testnet'));
  const deployment = lane.provisioning.gatewayDeploymentConfig;
  deployment.resources = parseGatewayDeploymentResources({
    ...deployment.resources,
    authWorker: { ...deployment.resources.authWorker, accounts },
  });
  delete deployment.origins.formerGateways;
  return { lane, deployment };
}

function workerVars(lane: ReturnType<typeof readBackendLane>): Record<string, string> {
  const deployment = lane.provisioning.gatewayDeploymentConfig;
  const { site, walletOrigin, emailOtpDelivery } = lane;
  return buildWorkerVars(
    deployment,
    'APAC',
    site.origin,
    walletOrigin,
    emailOtpDelivery,
    site.docsOrigin,
  );
}

/** A Wallet host with the files of the packages that the last step reads. */
async function withWalletHost(run: (output: string) => void | Promise<void>): Promise<void> {
  const output = mkdtempSync(path.join(os.tmpdir(), 'seams-account-frame-'));
  try {
    mkdirSync(path.join(output, 'wallet-service'));
    const shipped = path.join(walletRoot, 'dist/public');
    for (const file of ['wallet-service/index.html', '_headers']) {
      writeFileSync(path.join(output, file), readFileSync(path.join(shipped, file)));
    }
    writeFileSync(path.join(output, 'index.html'), '<title>Seams Wallet Settings</title>');
    await run(output);
  } finally {
    rmSync(output, { recursive: true });
  }
}

const read = (output: string, file: string) => readFileSync(path.join(output, file), 'utf8');

test('production, and a lane with its accounts off, serve and trust nothing', async () => {
  const committed = ['production-mainnet', 'production-testnet'];
  const lanes = [...committed.map(readBackendLane), stagingLane({ kind: 'off' }).lane];
  for (const lane of lanes) {
    await withWalletHost((output) => {
      const document = read(output, 'wallet-service/index.html');
      const headers = read(output, '_headers');
      finishWalletHost(lane, output);
      const files = ['_headers', '_redirects', 'index.html', 'wallet-service'];
      expect(readdirSync(output).sort()).toEqual(files);
      expect(read(output, '_headers')).toBe(`${headers}\n/*\n  X-Robots-Tag: noindex\n`);
      expect(read(output, 'wallet-service/index.html')).toBe(document);
    });
    const names = Object.keys(workerVars(lane));
    expect(names.filter((name) => name.startsWith('AUTH_'))).toEqual([]);
    const paths = walletHostChecks(lane).map((check) =>
      typeof check === 'string' ? check : check.path,
    );
    expect(paths.filter((checked) => checked.startsWith('/account/'))).toEqual([]);
    expect(accountOrigin(lane)).toBeNull();
  }
});

test('the committed staging lane has its accounts on, with one Gateway host', async () => {
  const lane = readBackendLane('staging-testnet');
  expect(lane.provisioning.gatewayDeploymentConfig.origins.formerGateways).toBeUndefined();
  await withWalletHost((output) => {
    finishWalletHost(lane, output);
    expect(readdirSync(path.join(output, 'account')).sort()).toEqual([
      'account-frame.js',
      'index.html',
    ]);
  });
  expect(workerVars(lane).AUTH_ISSUER).toBe('https://staging.auth.seams.sh');
});

test('a lane with its accounts on serves the frame, pins its Gateway and trusts the keys', async () => {
  const { lane } = stagingLane(ACCOUNTS_ON);
  await withWalletHost(async (output) => {
    const shippedHeaders = read(output, '_headers');
    finishWalletHost(lane, output);

    const html = read(output, 'account/index.html');
    const config = /id="seams-account-config">(.*?)<\/script>/u.exec(html)?.[1] ?? 'null';
    expect(JSON.parse(config)).toEqual({
      authApiUrl: 'https://staging.auth.seams.sh',
      rpId: 'staging.sign.seams.sh',
      purposes: { wallet: { en: expect.any(String), ja: expect.any(String) } },
    });
    expect(read(output, FRAME_SCRIPT)).toBe(
      readFileSync(path.join(hostRoot, 'dist/account-origin/account-frame.js'), 'utf8'),
    );
    const headers = read(output, '_headers');
    expect(headers.startsWith(shippedHeaders)).toBe(true);
    const rule = /\n\/account\/\*\n((?: {2}.*\n)+)/u.exec(headers)?.[1] ?? '';
    const csp = /Content-Security-Policy: (.*)/u.exec(rule)?.[1] ?? '';
    expect(rule).toContain('  Cache-Control: no-store\n');
    expect(rule).toContain('  X-Content-Type-Options: nosniff\n');
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'self' https://staging.auth.seams.sh;");

    const pinned = read(output, 'wallet-service/index.html');
    const pin = '<meta name="seams-gateway-origin" content="https://staging.api.seams.sh" />';
    expect(pinned.split(pin)).toHaveLength(2);
    expect(pinned.indexOf(pin)).toBeLessThan(pinned.indexOf('<script'));
    expect(() => finishWalletHost(lane, output)).toThrow('cannot take the Gateway pin');

    const checkOf = (checked: object, target: string) => {
      const found = walletHostChecks(checked).find(
        (check) => typeof check === 'object' && check.path === target,
      );
      if (!found) throw new Error(`no check of ${target}`);
      return found.isReady;
    };
    const frame = checkOf(lane, '/account/');
    const answer = (body: string, policy = csp) =>
      new Response(body, { headers: { 'content-security-policy': policy } });
    expect(await frame(answer(html))).toBe(true);
    expect(await frame(answer(html, "default-src 'none'"))).toBe(false);
    expect(await frame(answer(html.replace('staging.auth', 'other.auth')))).toBe(false);
    expect(await frame(answer('<title>Seams Wallet Settings</title>'))).toBe(false);
    const script = checkOf(lane, FRAME_SCRIPT);
    const file = (type: string, status = 200) =>
      new Response('x', { status, headers: { 'content-type': type } });
    expect(await script(file('application/javascript'))).toBe(true);
    expect(await script(file('text/html'))).toBe(false);
    expect(await script(file('application/javascript', 404))).toBe(false);
    const document = checkOf(lane, '/wallet-service/index.html');
    expect(await document(new Response(pinned))).toBe(true);
    expect(await document(new Response(pinned.replace(pin, '')))).toBe(false);
    expect(await document(new Response(pinned.replace('.api.', '.other.')))).toBe(false);
    const off = checkOf(stagingLane({ kind: 'off' }).lane, '/wallet-service/index.html');
    expect(await off(new Response(pinned))).toBe(false);
  });
  const vars = workerVars(lane);
  expect(vars.AUTH_ISSUER).toBe('https://staging.auth.seams.sh');
  expect(JSON.parse(vars.AUTH_JWKS_JSON)).toEqual({ keys: [KEY.publicJwk] });
  expect(accountOrigin(lane)).toBe('https://staging.sign.seams.sh');
});

test('the Auth Worker asks the Gateway about a method only when the accounts are on', () => {
  const environment = { AUTH_EMAIL_FROM_ADDRESS: 'accounts@staging.seams.sh' };
  const source = (accounts: object) => {
    const { lane, deployment } = stagingLane(accounts);
    const { vars } = buildAuthWorkerConfig(lane, deployment, '/console', environment);
    return vars.AUTH_WALLET_METHOD_SOURCE;
  };
  expect(source(ACCOUNTS_ON)).toBe('https://staging.api.seams.sh/wallet/method-source');
  expect(source({ kind: 'off' })).toBeUndefined();
});

test('accounts need a database and one Gateway host', () => {
  const pending = stagingLane(ACCOUNTS_ON);
  pending.deployment.resources.authWorker.d1 = { kind: 'pending', name: 'seams-auth-staging-sin' };
  expect(() => workerVars(pending.lane)).toThrow('allocation is pending');
  // The pin refuses a former host, so the apps that still use it would stop.
  const former = stagingLane(ACCOUNTS_ON);
  former.deployment.origins.formerGateways = ['https://staging.api.wallet.seams.sh'];
  expect(() => workerVars(former.lane)).toThrow('no former Gateway host');
});

test('a trusted key is an exact public key, and the Auth Worker signs only with one', async () => {
  const other = signingKey();
  const parse = (...trustedKeys: object[]) => stagingLane({ kind: 'on', trustedKeys });
  expect(() => stagingLane({ kind: 'on' })).toThrow('trustedKeys');
  expect(() => parse()).toThrow('must name a public key');
  expect(() => parse({ ...KEY.publicJwk, d: 'd'.repeat(43) })).toThrow('.d is not supported');
  expect(() => parse({ ...KEY.publicJwk, alg: 'none' })).toThrow('.alg must be ES256');
  expect(() => parse({ ...KEY.publicJwk, kid: 'k'.repeat(43) })).toThrow('must be the thumbprint');
  expect(() => parse(KEY.publicJwk, KEY.publicJwk)).toThrow('must name each key once');
  expect(() => stagingLane({ kind: 'maybe' })).toThrow('must be off or on');
  expect(() => parse(KEY.publicJwk, other.publicJwk)).not.toThrow();

  const served = (...keys: object[]) => Response.json({ keys });
  expect(await isAuthWorkerKeySet(served(KEY.publicJwk), ACCOUNTS_ON)).toBe(true);
  expect(await isAuthWorkerKeySet(served(other.publicJwk), ACCOUNTS_ON)).toBe(false);
  expect(await isAuthWorkerKeySet(served(KEY.publicJwk, other.publicJwk), ACCOUNTS_ON)).toBe(false);
  const wrongUse = { ...KEY.publicJwk, use: 'enc' };
  expect(await isAuthWorkerKeySet(served(wrongUse), ACCOUNTS_ON)).toBe(false);
  expect(await isAuthWorkerKeySet(served(), { kind: 'off' })).toBe(false);
  expect(await isAuthWorkerKeySet(served(other.publicJwk), { kind: 'off' })).toBe(true);
  const leaked = served({ ...other.publicJwk, d: 'd' });
  expect(await isAuthWorkerKeySet(leaked, { kind: 'off' })).toBe(false);

  expect(() => assertTrustedSigningKey(ACCOUNTS_ON, KEY.privateJwk)).not.toThrow();
  for (const wrong of [other.privateJwk, '{}', undefined]) {
    expect(() => assertTrustedSigningKey(ACCOUNTS_ON, wrong)).toThrow('is not a key');
  }
  expect(() => assertTrustedSigningKey({ kind: 'off' }, undefined)).not.toThrow();
});

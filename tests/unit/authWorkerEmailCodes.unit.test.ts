import { expect, test } from '@playwright/test';
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Miniflare } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';
import { generateTokenSigningJwk } from '@seams/host/auth-worker';
import authWorker from '../../packages/wallet-console-server-ts/src/router/cloudflare/d1AuthWorker';
import {
  codeFromSubject,
  parseTestEmailDomain,
} from '../../packages/wallet-console-server-ts/src/authWorker/emailCodes';

// The Console's Auth Worker: its entry as a lane deploys it, with a real D1 database. Only the
// Resend API is a stand-in. An address of the test domain gets its code in the answer; every
// other address gets an email and no code.

const ISSUER = 'https://auth.staging.example.test';
const ACCOUNT_ORIGIN = 'https://wallet.staging.example.test';
const TEST_DOMAIN = 'staging-accounts.test';
const RESEND_URL = 'https://api.resend.com/emails';
const DEPLOYMENT = {
  credential: {
    apiKeyId: 'key-staging',
    publishableKey: 'pk_staging_1',
    allowedOrigins: [ACCOUNT_ORIGIN],
    scopes: ['accounts.create'],
  },
  deployment: {
    orgId: 'org-staging',
    projectId: 'project-staging',
    environmentId: 'project-staging:dev',
    environmentKey: 'dev',
    signingRootVersion: 'v1',
  },
  tenantRoot: {
    identityDigestB64u: 'identity-digest',
    custodyLineageB64u: 'custody-lineage',
    signingRootId: 'project-staging:dev',
  },
};

type Sent = { readonly to: string; readonly subject: string; readonly from: string };

async function openLane(overrides: Record<string, string | undefined> = {}) {
  const runtime = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response("auth"); } };',
    compatibilityDate: '2026-04-17',
    d1Databases: { AUTH_DB: 'auth-worker-email-codes' },
  });
  const database = await runtime.getD1Database('AUTH_DB');
  const migrations = path.join(
    path.dirname(createRequire(import.meta.url).resolve('@seams/host/package.json')),
    'dist/migrations/d1-auth',
  );
  for (const name of (await readdir(migrations)).sort()) {
    const sql = await readFile(path.join(migrations, name), 'utf8');
    for (const statement of unstable_splitSqlQuery(sql)) await database.prepare(statement).run();
  }
  const env = {
    AUTH_DB: database,
    WALLET_LOCAL_DEPLOYMENT_JSON: JSON.stringify(DEPLOYMENT),
    AUTH_ISSUER: ISSUER,
    AUTH_APP_NAME: 'Seams staging',
    AUTH_RP_ID: 'wallet.staging.example.test',
    AUTH_ACCOUNT_ORIGINS: ACCOUNT_ORIGIN,
    AUTH_TOKEN_SIGNING_JWK: JSON.stringify(await generateTokenSigningJwk()),
    AUTH_EMAIL_CODE_SECRET: 'staging-email-code-secret-0123456789abcdef',
    RESEND_API_KEY: 're_test_0123456789',
    AUTH_EMAIL_FROM_ADDRESS: 'Accounts@Staging.Example.test',
    AUTH_TEST_EMAIL_DOMAIN: TEST_DOMAIN,
    ...overrides,
  };
  const sent: Sent[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url !== RESEND_URL) return await realFetch(input, init);
    const body = JSON.parse(String(init?.body)) as { to: string[]; subject: string; from: string };
    sent.push({ to: body.to[0] ?? '', subject: body.subject, from: body.from });
    return Response.json({ id: `email-${sent.length}` });
  }) as typeof fetch;

  let source = 0;
  async function post(route: string, body: object) {
    source += 1;
    const response = await authWorker.fetch(
      new Request(`${ISSUER}${route}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: ACCOUNT_ORIGIN,
          authorization: 'Bearer pk_staging_1',
          'x-seams-environment-id': 'project-staging:dev',
          'x-seams-app-origin': ACCOUNT_ORIGIN,
          'cf-connecting-ip': `203.0.113.${source}`,
        },
        body: JSON.stringify(body),
      }),
      env as unknown as Parameters<typeof authWorker.fetch>[1],
    );
    return { status: response.status, body: (await response.json()) as Record<string, string> };
  }
  return {
    post,
    sent,
    async close() {
      globalThis.fetch = realFetch;
      await runtime.dispose();
    },
  };
}

async function signIn(lane: Awaited<ReturnType<typeof openLane>>, codeId: string, code: string) {
  return await lane.post('/v1/sign-in', { proof: { factor: 'email_code', codeId, code } });
}

test('a test address gets its code in the answer, and a real address gets an email', async () => {
  const lane = await openLane();
  try {
    const tester = await lane.post('/v1/email-codes', {
      audience: 'login',
      email: `Tester@${TEST_DOMAIN}`,
    });
    expect(tester.status).toBe(200);
    expect(tester.body.code).toMatch(/^\d{6}$/);
    expect((await signIn(lane, tester.body.codeId, tester.body.code)).status).toBe(200);

    const person = await lane.post('/v1/email-codes', {
      audience: 'login',
      email: 'person@example.com',
    });
    expect(person.status).toBe(200);
    expect(person.body.code).toBeUndefined();
    expect(lane.sent).toHaveLength(1);
    expect(lane.sent[0]).toMatchObject({
      to: 'person@example.com',
      from: 'Seams staging <accounts@staging.example.test>',
    });
    // The code of the email signs in, so the email is the only way to the code.
    const code = codeFromSubject(lane.sent[0].subject);
    expect((await signIn(lane, person.body.codeId, code)).status).toBe(200);
  } finally {
    await lane.close();
  }
});

test('parallel requests each get the code of their own address', async () => {
  const lane = await openLane();
  try {
    const answers = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        lane.post('/v1/email-codes', { audience: 'login', email: `tester${index}@${TEST_DOMAIN}` }),
      ),
    );
    for (const answer of answers) expect(answer.status).toBe(200);
    const signedIn = await Promise.all(
      answers.map((answer) => signIn(lane, answer.body.codeId, answer.body.code)),
    );
    expect(signedIn.map((answer) => answer.status)).toEqual(Array(8).fill(200));
    expect(lane.sent).toHaveLength(0);
  } finally {
    await lane.close();
  }
});

test('the code is read from the English and the Japanese subject', async () => {
  expect(codeFromSubject('123456 is your Seams staging code')).toBe('123456');
  expect(codeFromSubject('Seams staging の確認コード: 654321')).toBe('654321');
  expect(() => codeFromSubject('Your Seams staging code')).toThrow('holds no code');

  const lane = await openLane();
  try {
    const answer = await lane.post('/v1/email-codes', {
      audience: 'login',
      email: `tester@${TEST_DOMAIN}`,
      locale: 'ja',
    });
    expect(answer.status).toBe(200);
    expect((await signIn(lane, answer.body.codeId, answer.body.code)).status).toBe(200);
  } finally {
    await lane.close();
  }
});

test('the test domain is a reserved name, and a lane with none gives no code', async () => {
  expect(parseTestEmailDomain(undefined)).toBeNull();
  expect(parseTestEmailDomain(' Staging-Accounts.TEST ')).toBe(TEST_DOMAIN);
  for (const domain of ['example.com', 'test', '@staging-accounts.test', 'a..test']) {
    expect(() => parseTestEmailDomain(domain)).toThrow('AUTH_TEST_EMAIL_DOMAIN');
  }

  const lane = await openLane({ AUTH_TEST_EMAIL_DOMAIN: undefined });
  try {
    const answer = await lane.post('/v1/email-codes', {
      audience: 'login',
      email: `tester@${TEST_DOMAIN}`,
    });
    expect(answer.status).toBe(200);
    expect(answer.body.code).toBeUndefined();
    expect(lane.sent.map((email) => email.to)).toEqual([`tester@${TEST_DOMAIN}`]);
  } finally {
    await lane.close();
  }
});

test('the Console Auth Worker does not start with the local outbox or with no sender', async () => {
  for (const [overrides, message] of [
    [{ AUTH_EMAIL_DELIVERY_MODE: 'dev_outbox' }, 'unset AUTH_EMAIL_DELIVERY_MODE'],
    [{ RESEND_API_KEY: undefined }, 'RESEND_API_KEY is required'],
    [{ AUTH_EMAIL_FROM_ADDRESS: 'accounts' }, 'must be an email address'],
  ] as const) {
    const lane = await openLane(overrides);
    try {
      await expect(
        lane.post('/v1/email-codes', { audience: 'login', email: 'person@example.com' }),
      ).rejects.toThrow(message);
    } finally {
      await lane.close();
    }
  }
});

import { expect, test } from '@playwright/test';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Miniflare, Response as MiniflareResponse } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';
import { isD1DatabaseLike } from '@seams/host/cloud-host';
import { createD1ConsoleAuditService } from '../../../packages/console-server-ts/src/audit/d1';
import { ConsoleSessionService } from '../../../packages/console-server-ts/src/boundary/session';
import type { D1DatabaseLike } from '../../../packages/console-server-ts/src/boundary/d1';
import { createD1ConsoleOrgProjectService } from '../../../packages/console-server-ts/src/orgProjectEnv/d1';
import { createAppSessionConsoleAuthAdapter } from '../../../packages/console-server-ts/src/router/consoleAppSessionAuth';
import { createD1ConsoleOrganizationAccessService } from '../../../packages/console-server-ts/src/teamRbac/d1';
import { createCheckoutConsoleRoute } from '../../../packages/wallet-console-server-ts/src/checkout/consoleRoute';
import { checkoutOperatorClient } from '../../../packages/wallet-console-server-ts/src/checkout/operatorClient';
import { createD1ConsoleWalletEnvironmentService } from '../../../packages/wallet-console-server-ts/src/environments';
import { authenticateWalletConsoleRequest } from '../../../packages/wallet-console-server-ts/src/router/walletConsoleAuth';
import { createD1TenantRootStepUpStoreV1 } from '../../../packages/wallet-console-server-ts/src/tenantRootSecurity/stepUpStore';
import { tenantRootRequestSessionIdV1 } from '../../../packages/wallet-console-server-ts/src/tenantRootSecurity/routeGuard';
import { createInMemoryConsoleSessionRevocationStore } from '../../helpers/consoleSessionRevocationStore';

// The Console's checkout routes, from the session of a member to the call that reaches the
// checkout service: who can do what, in which environment, and what the audit log keeps.

const repository = fileURLToPath(new URL('../../../', import.meta.url));
const namespace = 'checkout-acceptance';
const OPERATOR_TOKEN = 'operator-token-of-the-acceptance-run-0001';
const TOKEN_SECRET = 'isolated-checkout-session-secret';
const PROVIDER_KEY = 'rk_test_secret_of_the_merchant';
const SHOP = { org: 'org_shop', project: 'project_shop', environment: 'project_shop:prod' };
const OTHER = { org: 'org_other', project: 'project_other', environment: 'project_other:prod' };
const INVITATION = 'checkout-invitation-secret';
const NOW = Date.now();

type Seen = { method: string; path: string; authorization: string | undefined; body: string };

/** The checkout service as the Console sees it: it records each call and answers `next`. */
async function startService() {
  const seen: Seen[] = [];
  const state = { status: 200, body: {} as unknown, drop: false };
  const read = async (request: IncomingMessage): Promise<string> => {
    let text = '';
    for await (const chunk of request) text += String(chunk);
    return text;
  };
  const server: Server = createServer((request, response) => {
    void read(request).then((body) => {
      const { method = '', url = '', headers } = request;
      seen.push({ method, path: url, authorization: headers.authorization, body });
      if (state.drop) return request.socket.destroy();
      response.writeHead(state.status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(state.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The service has no port');
  return {
    seen,
    state,
    origin: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function signToken(input: { payload: Record<string, unknown> }): string {
  const payload = Buffer.from(JSON.stringify(input.payload)).toString('base64url');
  return `${payload}.${createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url')}`;
}

function verifyToken(token: string): { valid: boolean; payload?: unknown } {
  const [payload = '', signature = ''] = token.split('.');
  const expected = createHmac('sha256', TOKEN_SECRET).update(payload).digest();
  const actual = Buffer.from(signature, 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    return { valid: false };
  return { valid: true, payload: JSON.parse(Buffer.from(payload, 'base64url').toString()) };
}

async function migrate(database: D1DatabaseLike): Promise<void> {
  const directory = path.join(
    repository,
    'packages/wallet-console-server-ts/migrations/d1-console',
  );
  for (const name of (await readdir(directory)).sort()) {
    if (!name.endsWith('.sql')) continue;
    const sql = await readFile(path.join(directory, name), 'utf8');
    for (const statement of unstable_splitSqlQuery(sql)) await database.prepare(statement).run();
  }
}

async function compose(runtime: Miniflare, service: { origin: string } | null) {
  const database = await runtime.getD1Database('CONSOLE_DB');
  if (!isD1DatabaseLike(database)) throw new Error('The D1 binding is unavailable');
  const orgProjectEnv = await createD1ConsoleOrgProjectService({ database, namespace });
  const organizationAccess = await createD1ConsoleOrganizationAccessService({
    database,
    namespace,
    createInvitationToken: () => INVITATION,
  });
  const walletEnvironments = await createD1ConsoleWalletEnvironmentService({ database, namespace });
  const audit = await createD1ConsoleAuditService({ database, namespace });
  const stepUp = createD1TenantRootStepUpStoreV1({ database, namespace });
  const session = new ConsoleSessionService({
    jwt: { signToken, verifyToken },
    revocations: createInMemoryConsoleSessionRevocationStore(),
    cookie: { name: 'session', buildSetHeader: () => '', buildClearHeader: () => '' },
  });
  const auth = createAppSessionConsoleAuthAdapter({
    session,
    organizationAccess,
    provisioning: { orgProjectEnv, audit },
  });
  const route = createCheckoutConsoleRoute({
    auth,
    walletEnvironments,
    stepUp,
    audit,
    checkout: checkoutOperatorClient(
      service
        ? { CHECKOUT_SERVICE_ORIGIN: service.origin, CHECKOUT_OPERATOR_TOKEN: OPERATOR_TOKEN }
        : {},
    ),
    now: () => NOW,
  });
  const emailOf = (userId: string): string => `${userId}@acceptance.invalid`;
  const sessions = new Map<string, Promise<string>>();
  /** One session of each member in each organization. A step-up belongs to one session. */
  function token(userId: string, orgId: string): Promise<string> {
    const key = `${userId} ${orgId}`;
    const known = sessions.get(key) ?? signIn(userId, orgId);
    sessions.set(key, known);
    return known;
  }
  const signIn = (userId: string, orgId: string) =>
    session.signJwt(userId, {
      kind: 'app_session_v1',
      appSessionVersion: 'checkout-acceptance-v1',
      orgId,
      email: emailOf(userId),
      provider: 'oidc',
      oidcProvider: 'google',
      oidcEmailVerified: true,
    });

  async function makeOrganization({ org, project, environment }: typeof SHOP, owner: string) {
    const context = { orgId: org, actorUserId: owner };
    await orgProjectEnv.upsertOrganization(context, { name: org });
    await orgProjectEnv.createProject(context, { id: project, name: project });
    await organizationAccess.bootstrapInitialOwner({
      orgId: org,
      userId: owner,
      email: emailOf(owner),
      displayName: owner,
    });
    await walletEnvironments.createEnvironment(context, {
      id: environment,
      projectId: project,
      key: 'prod',
      signingRootVersion: 'v1',
      status: 'ACTIVE',
    });
  }

  async function addMember(userId: string, accessLevel: 'viewer' | 'editor'): Promise<void> {
    const { invitation } = await organizationAccess.invite(
      { orgId: SHOP.org, actorUserId: 'owner' },
      {
        email: emailOf(userId),
        role: 'MEMBER',
        projectAccess: [{ projectId: SHOP.project, accessLevel }],
      },
    );
    await organizationAccess.acceptInvitation(
      { userId, verifiedEmail: emailOf(userId) },
      invitation.id,
      { token: INVITATION },
    );
  }

  /** One call of a member, in the environment that the member selected. */
  async function call(
    userId: string,
    method: string,
    route_: string,
    options: { readonly body?: unknown; readonly at?: typeof SHOP; readonly org?: string } = {},
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const { at = SHOP, org = at.org, body } = options;
    const response = await route(
      new Request(`https://console.acceptance.invalid${route_}`, {
        method,
        headers: {
          authorization: `Bearer ${await token(userId, org)}`,
          'x-console-project-id': at.project,
          'x-console-environment-id': at.environment,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
    if (!response) throw new Error(`No route took ${method} ${route_}`);
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  /** The member proves presence now, as the step-up ceremony records it. */
  async function proveNow(userId: string): Promise<void> {
    const request = new Request('https://console.acceptance.invalid/', {
      headers: { authorization: `Bearer ${await token(userId, SHOP.org)}` },
    });
    const authenticated = await authenticateWalletConsoleRequest(
      Object.fromEntries(request.headers.entries()),
      auth,
    );
    if (!authenticated.ok) throw new Error('The member is not signed in');
    await stepUp.recordStepUp({
      orgId: SHOP.org,
      actorUserId: userId,
      sessionId: await tenantRootRequestSessionIdV1(request, authenticated.claims.sessionId),
      method: 'webauthn_platform_v1',
      verifiedAtMs: NOW - 1000,
    });
  }

  return { database, audit, call, makeOrganization, addMember, proveNow };
}

const ROUTES = {
  configure: ['PUT', '/console/checkout', { routing: {}, eventUrl: null }],
  connect: ['PUT', '/console/checkout/rails/stripe', { restrictedKey: PROVIDER_KEY }],
  refund: ['POST', '/console/checkout/orders/ord-1/refunds', { reference: 'r1', amount: 100 }],
  review: ['POST', '/console/checkout/orders/ord-1/review', { paymentIds: ['pay-1'] }],
} as const;

test('the Console decides who reaches the checkout service, and for which environment', async () => {
  const runtime = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response("Checkout acceptance"); } };',
    compatibilityDate: '2026-04-17',
    d1Databases: { CONSOLE_DB: 'checkout-console' },
  });
  const service = await startService();
  try {
    const database = await runtime.getD1Database('CONSOLE_DB');
    if (!isD1DatabaseLike(database)) throw new Error('The D1 binding is unavailable');
    await migrate(database);
    const shop = await compose(runtime, service);
    await shop.makeOrganization(SHOP, 'owner');
    await shop.makeOrganization(OTHER, 'stranger');
    await shop.addMember('viewer', 'viewer');
    await shop.addMember('editor', 'editor');
    const prefix = `/checkout/projects/${encodeURIComponent(SHOP.environment)}`;

    // Reads: each member of the project, with the operator's credential and the own environment.
    for (const member of ['owner', 'viewer', 'editor']) {
      expect((await shop.call(member, 'GET', '/console/checkout')).status, member).toBe(200);
    }
    await shop.call('viewer', 'GET', '/console/checkout/orders?before=5&needsReview=1&customer=x');
    expect(service.seen.at(-1)).toEqual({
      method: 'GET',
      path: `${prefix}/orders?before=5&needsReview=1`,
      authorization: `Bearer ${OPERATOR_TOKEN}`,
      body: '',
    });

    // Another organization's environment, its own name for it, and a path out of the project.
    const before = service.seen.length;
    const foreign: [string, string, typeof SHOP, string][] = [
      ['owner', '/console/checkout', OTHER, SHOP.org],
      ['owner', '/console/checkout', { ...SHOP, environment: OTHER.environment }, SHOP.org],
      ['owner', '/console/checkout', { ...OTHER, environment: SHOP.environment }, SHOP.org],
      ['stranger', '/console/checkout', SHOP, OTHER.org],
      ['owner', '/console/checkout/orders/..%2F..%2Fproject_other', SHOP, SHOP.org],
      ['owner', '/console/checkout/orders/%252e%252e', SHOP, SHOP.org],
      ['owner', '/console/checkout/unknown', SHOP, SHOP.org],
    ];
    for (const [user, route, at, org] of foreign) {
      const answer = await shop.call(user, 'GET', route, { at, org });
      expect(answer.status, `${user} ${route} ${at.environment}`).toBeGreaterThanOrEqual(400);
    }
    expect(service.seen).toHaveLength(before);

    // Changes. Only the review needs no fresh step-up, because it moves no money.
    const answerOf = async (member: string, name: keyof typeof ROUTES) => {
      const [method, route, body] = ROUTES[name];
      return shop.call(member, method, route, { body });
    };
    for (const name of ['configure', 'connect', 'refund', 'review'] as const) {
      expect((await answerOf('viewer', name)).status, `viewer ${name}`).toBe(403);
    }
    expect((await answerOf('editor', 'review')).status).toBe(200);
    for (const name of ['configure', 'connect'] as const) {
      expect((await answerOf('editor', name)).body.code, `editor ${name}`).toBe('forbidden');
    }
    for (const name of ['configure', 'connect', 'refund'] as const) {
      expect((await answerOf('owner', name)).body.code, name).toBe('step_up_required');
    }
    expect((await answerOf('editor', 'refund')).body.code).toBe('step_up_required');

    await shop.proveNow('owner');
    service.state.body = { refunds: [{ id: 'ref-1' }] };
    for (const name of ['configure', 'connect', 'refund'] as const) {
      const answer = await answerOf('owner', name);
      expect(answer, name).toMatchObject({ status: 200, body: { ok: true } });
    }
    expect(service.seen.at(-2)).toMatchObject({
      method: 'PUT',
      path: `${prefix}/rails/stripe`,
      body: JSON.stringify(ROUTES.connect[2]),
    });
    expect(service.seen.at(-1)).toMatchObject({ path: `${prefix}/orders/ord-1/refunds` });

    // A refusal of the service goes to the member. A fault of this deployment does not look like
    // a lost session, and a call with no answer is not reported as made or as refused.
    service.state.status = 409;
    service.state.body = { error: { code: 'refund_not_possible', message: 'At most 100' } };
    expect(await answerOf('owner', 'refund')).toEqual({
      status: 409,
      body: { ok: false, code: 'refund_not_possible', message: 'At most 100' },
    });
    service.state.status = 401;
    expect((await answerOf('owner', 'refund')).status).toBe(502);
    service.state.drop = true;
    expect((await answerOf('owner', 'refund')).body.code).toBe('checkout_unavailable');

    const events = await shop.audit.listEvents(
      { orgId: SHOP.org, actorUserId: 'owner' },
      { limit: 100 },
    );
    const checkoutEvents = events.filter((event) => event.action.startsWith('checkout.'));
    const outcomes = checkoutEvents.map((event) => `${event.action}:${event.outcome}`).sort();
    expect(outcomes).toEqual([
      'checkout.configure:SUCCESS',
      'checkout.order.refund:FAILURE',
      'checkout.order.refund:FAILURE',
      'checkout.order.refund:PENDING',
      'checkout.order.refund:SUCCESS',
      'checkout.order.review:SUCCESS',
      'checkout.rail.connect:SUCCESS',
    ]);
    expect(
      checkoutEvents.find(
        (event) => event.outcome === 'SUCCESS' && event.action.endsWith('refund'),
      ),
    ).toMatchObject({
      environmentId: SHOP.environment,
      metadata: { orderId: 'ord-1', refundId: 'ref-1' },
    });
    const kept = JSON.stringify(events);
    expect(kept).not.toContain(PROVIDER_KEY);
    expect(kept).not.toContain(OPERATOR_TOKEN);

    const none = await compose(runtime, null);
    expect((await none.call('owner', 'GET', '/console/checkout')).body.code).toBe(
      'checkout_not_configured',
    );
  } finally {
    await service.close();
    await runtime.dispose();
  }
});

test('the client works in the Workers runtime, and follows no redirect', async () => {
  const bundle = await build({
    stdin: {
      contents: `
        import { checkoutOperatorClient } from './packages/wallet-console-server-ts/src/checkout/operatorClient';
        export default {
          async fetch(request, env) {
            const client = checkoutOperatorClient(env);
            const answer = await client.call({ method: 'PUT', projectId: 'a:b', segments: ['rails', 'stripe'], body: { key: 1 } });
            return Response.json(answer);
          },
        };`,
      resolveDir: repository,
    },
    bundle: true,
    write: false,
    format: 'esm',
    plugins: [
      {
        // The client needs one helper of this package, whose other code needs a larger build.
        name: 'one-helper-of-the-host',
        setup(bundler) {
          const path = 'host-helper';
          bundler.onResolve({ filter: /^@seams\/host\/cloud-host$/ }, () => ({
            path,
            namespace: path,
          }));
          bundler.onLoad({ filter: /.*/, namespace: path }, () => ({
            contents: `export const isPlainObject = (value) =>
              typeof value === 'object' && value !== null && !Array.isArray(value);`,
          }));
        },
      },
    ],
  });
  const seen: string[] = [];
  const json = (body: unknown): MiniflareResponse =>
    new MiniflareResponse(JSON.stringify(body), {
      headers: { 'content-type': 'application/json' },
    });
  let answer = (): MiniflareResponse => json({ rail: 'stripe' });
  const runtime = new Miniflare({
    modules: true,
    script: bundle.outputFiles[0]!.text,
    compatibilityDate: '2026-04-17',
    compatibilityFlags: ['nodejs_compat'],
    bindings: {
      CHECKOUT_SERVICE_ORIGIN: 'https://checkout.acceptance.invalid',
      CHECKOUT_OPERATOR_TOKEN: OPERATOR_TOKEN,
    },
    outboundService(request) {
      seen.push(`${request.method} ${request.url} ${request.headers.get('authorization')}`);
      return answer();
    },
  });
  const call = async (): Promise<unknown> =>
    (await runtime.dispatchFetch('https://console.acceptance.invalid/')).json();
  try {
    expect(await call()).toEqual({ kind: 'done', value: { rail: 'stripe' } });
    expect(seen).toEqual([
      `PUT https://checkout.acceptance.invalid/checkout/projects/a%3Ab/rails/stripe Bearer ${OPERATOR_TOKEN}`,
    ]);
    answer = () =>
      new MiniflareResponse(null, {
        status: 302,
        headers: { location: 'https://elsewhere.invalid/' },
      });
    expect(await call()).toEqual({ kind: 'no_answer' });
    expect(seen).toHaveLength(2);
  } finally {
    await runtime.dispose();
  }
});

test('a deployment with half of the checkout configuration does not start', () => {
  const token = OPERATOR_TOKEN;
  const origin = 'https://checkout.example.com';
  expect(checkoutOperatorClient({})).toBeNull();
  const bad = [
    { CHECKOUT_SERVICE_ORIGIN: origin },
    { CHECKOUT_OPERATOR_TOKEN: token },
    { CHECKOUT_SERVICE_ORIGIN: origin, CHECKOUT_OPERATOR_TOKEN: 'short' },
    { CHECKOUT_SERVICE_ORIGIN: 'http://checkout.example.com', CHECKOUT_OPERATOR_TOKEN: token },
  ];
  for (const env of bad) expect(() => checkoutOperatorClient(env)).toThrow();
});

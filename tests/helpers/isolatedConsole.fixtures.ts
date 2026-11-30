import type { BrowserContext, CDPSession, Page } from '@playwright/test';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';
import { isD1DatabaseLike } from '@seams/host/cloud-host';
import type { D1DatabaseLike } from '../../packages/console-server-ts/src/boundary/d1';
import { ConsoleSessionService } from '../../packages/console-server-ts/src/boundary/session';
import type { HostedConsoleIdentityPort } from '../../packages/wallet-console-server-ts/src/router/hostedConsoleAuth';
import { HostedConsoleAuthHandler } from '../../packages/wallet-console-server-ts/src/router/hostedConsoleAuth';
import { createCloudflareD1AccountServiceBundle } from '../../packages/console-server-ts/src/router/cloudflare/d1AccountServices';
import { WalletServiceProvisioningAdapter } from '../../packages/wallet-console-server-ts/src/accountPlatform/provisioning';
import { createD1ConsoleWalletEnvironmentService } from '../../packages/wallet-console-server-ts/src/environments/d1';
import { createCloudflareConsoleRouter } from '../../packages/wallet-console-server-ts/src/router/cloudflare/createCloudflareConsoleRouter';
import { createConsoleSessionAuthAdapter } from '../../packages/wallet-console-server-ts/src/router/cloudflare/d1StagingSession';
import { createD1ConsoleStepUpCredentialStoreV1 } from '../../packages/wallet-console-server-ts/src/tenantRootSecurity/stepUpCredentialStore';
import { createConsoleStepUpRouteV1 } from '../../packages/wallet-console-server-ts/src/tenantRootSecurity/stepUpRoute';
import { createD1TenantRootStepUpStoreV1 } from '../../packages/wallet-console-server-ts/src/tenantRootSecurity/stepUpStore';
import { createConsoleWebAuthnPortV1 } from '../../packages/wallet-console-server-ts/src/tenantRootSecurity/stepUpWebAuthnAdapter';
import { createInMemoryConsoleSessionRevocationStore } from './consoleSessionRevocationStore';

// The Console with one project, from the database to the page in the browser. Only the identity
// provider is a stand-in.

const repository = fileURLToPath(new URL('../../', import.meta.url));
const TOKEN_SECRET = 'isolated-console-session-secret';
const COOKIE = 'isolated-console-session';
const NAMESPACE = 'isolated-console';
const ORG = 'organisation-isolated';
const PROJECT = 'project-isolated';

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

/** Applies each migration of the Console's database. */
async function migrateConsole(database: D1DatabaseLike): Promise<void> {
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

async function readText(request: IncomingMessage): Promise<string> {
  let text = '';
  for await (const chunk of request) text += String(chunk);
  return text;
}

/** Serves a handler on a local port. */
async function serveLocal(
  handle: (request: IncomingMessage, response: ServerResponse) => Promise<void>,
): Promise<{ readonly origin: string; close(): Promise<void> }> {
  const server: Server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      response.writeHead(500).end(String(error));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The server has no port');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

const emailOf = (member: string): string => `${member}@console.invalid`;

/** Signs in the member that the code names. */
const identity: HostedConsoleIdentityPort = {
  async verifyGoogleLogin() {
    return { ok: false, verified: false, code: 'not_configured', message: 'No Google' };
  },
  async verifyGithubOAuthCode({ code }) {
    return {
      ok: true,
      verified: true,
      userId: code,
      providerSubject: code,
      sub: code,
      email: emailOf(code),
      name: code,
    };
  },
};

type PasskeyDevice = { readonly client: CDPSession; readonly authenticatorId: string };

/** A passkey device in a page. It has the passkeys of the member's device before it. */
async function addPasskeyDevice(page: Page, before?: PasskeyDevice): Promise<PasskeyDevice> {
  const client = await page.context().newCDPSession(page);
  await client.send('WebAuthn.enable');
  const { authenticatorId } = await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  if (before) {
    const { credentials } = await before.client.send('WebAuthn.getCredentials', {
      authenticatorId: before.authenticatorId,
    });
    for (const credential of credentials)
      await client.send('WebAuthn.addCredential', { authenticatorId, credential });
  }
  return { client, authenticatorId };
}

export type IsolatedConsole = Awaited<ReturnType<typeof openIsolatedConsole>>;

/** The Console with one project, whose owner enabled the Wallet service. */
export async function openIsolatedConsole({ cacheDir }: { readonly cacheDir: string }) {
  const runtime = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response("Isolated Console"); } };',
    compatibilityDate: '2026-04-17',
    d1Databases: { CONSOLE_DB: 'isolated-console' },
  });
  const database = await runtime.getD1Database('CONSOLE_DB');
  if (!isD1DatabaseLike(database)) throw new Error('The D1 binding is unavailable');
  await migrateConsole(database);
  const core = await createCloudflareD1AccountServiceBundle({
    database,
    namespace: NAMESPACE,
    ensureSchema: true,
    externalDeletionGuard: null,
  });
  const walletEnvironments = await createD1ConsoleWalletEnvironmentService({
    database,
    namespace: NAMESPACE,
    ensureSchema: true,
  });
  const session = new ConsoleSessionService({
    jwt: {
      signToken: ({ payload }) => {
        const iat = Math.floor(Date.now() / 1000);
        return signToken({ payload: { iat, exp: iat + 3600, ...payload } });
      },
      verifyToken,
    },
    revocations: createInMemoryConsoleSessionRevocationStore(),
    cookie: {
      name: COOKIE,
      buildSetHeader: (token) => `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax`,
      buildClearHeader: () => `${COOKIE}=; HttpOnly; Path=/; Max-Age=0`,
    },
  });
  const auth = createConsoleSessionAuthAdapter({
    session,
    organizationAccess: core.organizationAccess,
  });
  const owner = { orgId: ORG, actorUserId: 'owner' };
  await core.account.createOrganization(
    {
      userId: 'owner',
      email: emailOf('owner'),
      name: 'owner',
      provider: 'oidc',
      platformSupport: false,
      orgId: null,
      projectId: null,
    },
    { id: ORG, name: 'Isolated console' },
  );
  await core.orgProjects.createProject(owner, { id: PROJECT, name: 'Project' });

  // The page and the Console's API have one origin, as in a deployment.
  let handler: HostedConsoleAuthHandler | null = null;
  let appOrigin = '';
  const api = await serveLocal(async (incoming, response) => {
    if (!handler) throw new Error('The Console is not ready');
    const body = await readText(incoming);
    const headers = new Headers();
    for (const [name, value] of Object.entries(incoming.headers))
      if (typeof value === 'string') headers.set(name, value);
    headers.set('origin', appOrigin);
    const pending: Promise<unknown>[] = [];
    const answer = await handler.fetch(
      new Request(`${appOrigin}${incoming.url}`, {
        method: incoming.method,
        headers,
        ...(body ? { body } : {}),
      }),
      {},
      {
        waitUntil: (work: Promise<unknown>) => void pending.push(work),
        passThroughOnException: () => undefined,
      },
    );
    await Promise.all(pending);
    response.writeHead(answer.status, Object.fromEntries(answer.headers));
    response.end(await answer.text());
  });

  const spare = await serveLocal(async () => undefined);
  await spare.close();
  const appDirectory = path.join(repository, 'apps/wallet-console');
  const appRequire = createRequire(path.join(appDirectory, 'package.json'));
  const vite = await import(appRequire.resolve('vite'));
  const frontend = await vite.createServer({
    configFile: path.join(appDirectory, 'vite.console.config.ts'),
    cacheDir,
    mode: 'wallet',
    base: '/',
    logLevel: 'error',
    server: {
      host: '127.0.0.1',
      // The default port of Vite can belong to another server at the other `localhost` address.
      port: Number(new URL(spare.origin).port),
      strictPort: true,
      hmr: false,
      forwardConsole: false,
      proxy: { '/console': { target: api.origin } },
    },
    define: {
      'import.meta.env.VITE_SITE_ORIGIN': 'window.location.origin',
      'import.meta.env.VITE_CONSOLE_BASE_URL': 'window.location.origin',
      'import.meta.env.VITE_RELAYER_URL': 'window.location.origin',
      'import.meta.env.VITE_DASHBOARD_DERIVATION_ROOT_ENABLED': JSON.stringify('true'),
    },
  });
  await frontend.listen();
  const local: unknown = frontend.resolvedUrls?.local[0];
  if (typeof local !== 'string') throw new Error('The Console page did not start');
  // A passkey needs a host name, so the page is not at an address.
  appOrigin = `http://localhost:${new URL(local).port}`;

  const stepUp = createD1TenantRootStepUpStoreV1({ database, namespace: NAMESPACE });
  const stepUpRoute = createConsoleStepUpRouteV1({
    auth,
    session,
    credentials: createD1ConsoleStepUpCredentialStoreV1({ database, namespace: NAMESPACE }),
    stepUp,
    webAuthn: createConsoleWebAuthnPortV1({
      rpId: 'localhost',
      rpName: 'Seams Console',
      expectedOrigin: appOrigin,
    }),
  });
  const router = createCloudflareConsoleRouter({
    auth,
    session,
    account: core.account,
    accountPlatform: core.accountPlatform,
    orgProjects: core.orgProjects,
    organizationAccess: core.organizationAccess,
    onboarding: core.onboarding,
    billing: core.billing,
    audit: core.audit,
    walletEnvironments,
    walletProvisioning: new WalletServiceProvisioningAdapter({
      deploymentId: 'isolated-console',
      namespace: NAMESPACE,
      environments: walletEnvironments,
      billing: core.billing,
      orgProjects: core.orgProjects,
    }),
    corsOrigins: [appOrigin],
  });
  handler = new HostedConsoleAuthHandler({
    handler: async (request, env, context) =>
      (await stepUpRoute(request)) ?? (await router(request, env, context)),
    audit: core.audit,
    identity,
    recordVerifiedGoogleIdentity: async () => undefined,
    providers: {
      google: { configured: false },
      github: {
        configured: true,
        clientId: 'isolated-console',
        callbackUrl: `${appOrigin}/dashboard/login`,
      },
    },
    session,
    account: core.account,
    organizationAccess: core.organizationAccess,
    corsOrigins: [appOrigin],
  });

  /** Signs a member in, as the page does after the identity provider. */
  async function signIn(
    member: string,
  ): Promise<{ readonly token: string; readonly enrollmentProof: string }> {
    const response = await fetch(`${appOrigin}/console/auth/github`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: member }),
    });
    const { enrollmentProof } = (await response.json()) as { enrollmentProof?: string };
    const cookie = response.headers.get('set-cookie') ?? '';
    const token = new RegExp(`${COOKIE}=([^;]+)`).exec(cookie)?.[1];
    if (!token || !enrollmentProof) throw new Error(`${member} could not sign in`);
    return { token, enrollmentProof };
  }

  // The owner's first visit makes the Wallet service and its environments.
  const { token } = await signIn('owner');
  const enabled = await fetch(`${appOrigin}/console/projects/${PROJECT}/services/wallet/enable`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: `${COOKIE}=${token}` },
    body: JSON.stringify({ operationId: 'enable-isolated-console', desiredRevision: 1 }),
  });
  if (!enabled.ok) throw new Error(`The Wallet service did not start: ${await enabled.text()}`);
  const environment = `${PROJECT}:dev`;

  const devices = new Map<string, PasskeyDevice>();

  return {
    origin: appOrigin,
    environment,
    /** The address of a page, with the project and environment selected. */
    href(pathname: string): string {
      const url = new URL(pathname, appOrigin);
      url.searchParams.set('db_org', ORG);
      url.searchParams.set('db_project', PROJECT);
      url.searchParams.set('db_env', environment);
      return url.href;
    },
    /** A page of this member: signed in, with the member's passkey device, which approves. */
    async openAs(context: BrowserContext, member: string): Promise<Page> {
      const { token: cookie, enrollmentProof } = await signIn(member);
      await context.addCookies([
        { name: COOKIE, value: cookie, url: appOrigin, httpOnly: true, sameSite: 'Lax' },
      ]);
      await context.addInitScript((proof) => {
        window.sessionStorage.setItem('seams.console.stepUpEnrollmentProof', proof);
      }, enrollmentProof);
      const page = await context.newPage();
      devices.set(member, await addPasskeyDevice(page, devices.get(member)));
      return page;
    },
    async close(): Promise<void> {
      await frontend.close();
      await api.close();
      await runtime.dispose();
    },
  };
}

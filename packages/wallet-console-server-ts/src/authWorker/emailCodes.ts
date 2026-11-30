import { AsyncLocalStorage } from 'node:async_hooks';
import { escapeHtml } from '@seams-internal/console-server/email/layout';
import { createResendConsoleEmailProvider } from '@seams-internal/console-server/email/providers';
import type { ConsoleEmailProvider } from '@seams-internal/console-server/email/types';

// The email sender of the Auth Worker. Each address gets a real email through Resend, except the
// addresses of one test domain: their code goes into the answer of the request that made it, so
// an automated check of a deployed lane can sign in. The test domain must be a reserved name,
// so no real mailbox can have an address there.

export interface AuthEmailEnv {
  readonly AUTH_APP_NAME: string;
  readonly RESEND_API_KEY?: string;
  readonly AUTH_EMAIL_FROM_ADDRESS?: string;
  /** A reserved domain, for example `staging-accounts.test`. A production lane has none. */
  readonly AUTH_TEST_EMAIL_DOMAIN?: string;
}

export interface AuthEmailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

export interface AuthEmailCodes {
  sendEmail(message: AuthEmailMessage): Promise<void>;
  /** Runs one request. The answer carries `code` when the request made a code for a test address. */
  handle(request: Request, handler: (request: Request) => Promise<Response>): Promise<Response>;
}

const EMAIL_ADDRESS_PATTERN = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/;
const DOMAIN_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
// RFC 2606 and RFC 6761: no mailbox can exist under these names.
const RESERVED_TOP_LEVEL_DOMAINS = new Set(['test', 'example', 'invalid', 'localhost']);
// The two subjects of `emailCodeMessage` in @seams/auth. A change there must change these.
const SUBJECT_CODE_PATTERNS = [/^(\d{6}) is your .+ code$/, /^.+ の確認コード: (\d{6})$/];

function requiredText(value: string | undefined, name: string): string {
  const text = value?.trim();
  if (!text) throw new Error(`${name} is required`);
  return text;
}

function parseFromAddress(value: string | undefined): string {
  const address = requiredText(value, 'AUTH_EMAIL_FROM_ADDRESS').toLowerCase();
  if (!EMAIL_ADDRESS_PATTERN.test(address)) {
    throw new Error('AUTH_EMAIL_FROM_ADDRESS must be an email address');
  }
  return address;
}

function parseSenderName(value: string): string {
  const name = requiredText(value, 'AUTH_APP_NAME');
  if (/[<>"\r\n]/.test(name)) throw new Error('AUTH_APP_NAME cannot hold <, >, " or a line break');
  return name;
}

export function parseTestEmailDomain(value: string | undefined): string | null {
  const domain = value?.trim().toLowerCase();
  if (!domain) return null;
  const labels = domain.split('.');
  const topLevel = labels.at(-1) ?? '';
  if (
    labels.length < 2 ||
    !labels.every((label) => DOMAIN_LABEL_PATTERN.test(label)) ||
    !RESERVED_TOP_LEVEL_DOMAINS.has(topLevel)
  ) {
    throw new Error(
      'AUTH_TEST_EMAIL_DOMAIN must be a domain under .test, .example, .invalid or .localhost',
    );
  }
  return domain;
}

function domainOf(address: string): string {
  return address.slice(address.lastIndexOf('@') + 1).toLowerCase();
}

export function codeFromSubject(subject: string): string {
  for (const pattern of SUBJECT_CODE_PATTERNS) {
    const code = pattern.exec(subject)?.[1];
    if (code) return code;
  }
  throw new Error('The subject of the email holds no code');
}

function textToHtml(text: string): string {
  return text
    .split('\n')
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join('');
}

async function withCode(response: Response, code: string): Promise<Response> {
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => null);
  if (!response.ok || !body || typeof body !== 'object' || Array.isArray(body)) return response;
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  return Response.json({ ...body, code }, { status: response.status, headers });
}

export function createAuthEmailCodes(
  env: AuthEmailEnv,
  provider?: ConsoleEmailProvider,
): AuthEmailCodes {
  const testDomain = parseTestEmailDomain(env.AUTH_TEST_EMAIL_DOMAIN);
  const sender =
    provider ??
    createResendConsoleEmailProvider({
      apiKey: requiredText(env.RESEND_API_KEY, 'RESEND_API_KEY'),
      from: `${parseSenderName(env.AUTH_APP_NAME)} <${parseFromAddress(env.AUTH_EMAIL_FROM_ADDRESS)}>`,
    });
  // One store for each request. A module variable gave parallel requests the code of another
  // address.
  const requestCodes = new AsyncLocalStorage<{ code: string | null }>();

  return {
    async sendEmail(message) {
      if (testDomain && domainOf(message.to) === testDomain) {
        const store = requestCodes.getStore();
        if (!store) throw new Error('A code for a test address needs a request');
        store.code = codeFromSubject(message.subject);
        return;
      }
      const result = await sender.send({
        outboxId: `auth-email-code/${crypto.randomUUID()}`,
        recipient: { email: message.to, displayName: '' },
        subject: message.subject,
        text: message.text,
        html: textToHtml(message.text),
      });
      if (result.kind !== 'SENT') {
        throw new Error(`The email code was not sent: ${result.errorCode}`);
      }
    },
    async handle(request, handler) {
      if (!testDomain) return await handler(request);
      const store: { code: string | null } = { code: null };
      const response = await requestCodes.run(store, () => handler(request));
      return store.code === null ? response : await withCode(response, store.code);
    },
  };
}

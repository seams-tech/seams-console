import { createAuthWorker, type AuthWorkerEnv } from '@seams/host/auth-worker';
import { createAuthEmailCodes, type AuthEmailEnv } from '../../authWorker/emailCodes';

// The Auth Worker of a Console lane: the Worker of @seams/host with the Console's email sender.
// Its database is `migrations/d1-auth` of @seams/host, and it binds the Wallet Console.

type CloudflareAuthWorkerEnv = AuthWorkerEnv & AuthEmailEnv;
type Handler = (request: Request) => Promise<Response>;

let started: { readonly env: CloudflareAuthWorkerEnv; readonly handler: Promise<Handler> } | null =
  null;

async function start(env: CloudflareAuthWorkerEnv): Promise<Handler> {
  // A deployed lane sends real email. `dev_outbox` is for the package's own local Worker.
  if (env.AUTH_EMAIL_DELIVERY_MODE) {
    throw new Error('The Console Auth Worker sends email itself: unset AUTH_EMAIL_DELIVERY_MODE');
  }
  const emailCodes = createAuthEmailCodes(env);
  const handler = await createAuthWorker(env, { sendEmail: emailCodes.sendEmail });
  return (request) => emailCodes.handle(request, handler);
}

async function fetch(request: Request, env: CloudflareAuthWorkerEnv): Promise<Response> {
  let current = started;
  if (current?.env !== env) {
    current = { env, handler: start(env) };
    started = current;
    // A failed start must not stay: the next request starts again.
    const failed = current;
    failed.handler.catch(() => {
      if (started === failed) started = null;
    });
  }
  return await (
    await current.handler
  )(request);
}

export default { fetch };

import { t } from '@core/i18n';
import { parseConsoleJson } from '@core/dashboard/consoleHttp';
import {
  clearStepUpEnrollmentProof,
  readStepUpEnrollmentProof,
  rememberStepUpEnrollmentReturn,
} from '@core/auth/stepUpEnrollmentProof';
import { markDashboardConsoleSignOut } from '@core/dashboard/consoleSession';
import { fetchWalletConsole, isResponseObject, type WalletRequestScope } from './consoleWalletHttp';

/* Fresh step-up of the Console session: the member's passkey, or the first one that the member
   registers after a sign-in. The server keeps the result, so no request carries a proof. Each
   step names the scope of the request that it serves: the Console serves both from one lane. */

type StepUpCeremony =
  | { readonly kind: 'registration'; readonly enrollmentProof: string }
  | { readonly kind: 'assertion'; readonly enrollmentProof?: never };

async function stepUpPost(
  scope: WalletRequestScope,
  path: string,
  body: unknown,
): Promise<Response> {
  return fetchWalletConsole({
    method: 'POST',
    path,
    body,
    operation: 'Passkey verification',
    scope,
  });
}

async function stepUpOptions(
  scope: WalletRequestScope,
  ceremony: StepUpCeremony,
): Promise<Response> {
  const body =
    ceremony.kind === 'registration' ? { enrollmentProof: ceremony.enrollmentProof } : {};
  return stepUpPost(scope, `/console/step-up/webauthn/${ceremony.kind}/options`, body);
}

async function verifyStepUpCredential(
  scope: WalletRequestScope,
  ceremony: StepUpCeremony,
  credential: Credential | null,
): Promise<void> {
  if (credential === null) throw new DOMException(t('commonStepUpCancelled'), 'AbortError');
  if (!(credential instanceof PublicKeyCredential))
    throw new Error(t('commonStepUpInvalidCredential'));
  const result = await stepUpPost(scope, `/console/step-up/webauthn/${ceremony.kind}/verify`, {
    response: JSON.stringify(credential.toJSON()),
    credentialIdB64u: credential.id,
    ...(ceremony.kind === 'registration' ? { enrollmentProof: ceremony.enrollmentProof } : {}),
  });
  if (ceremony.kind === 'registration' && result.status === 403) returnToFreshSignIn();
  if (!result.ok) throw new Error(t('commonStepUpFailed'));
}

async function ceremonyOptions(response: Response): Promise<string> {
  const body: unknown = await parseConsoleJson(response);
  if (
    !response.ok ||
    !isResponseObject(body) ||
    body.ok !== true ||
    typeof body.options !== 'string'
  ) {
    throw new Error(t('commonStepUpNotStarted'));
  }
  return body.options;
}

function returnToFreshSignIn(): never {
  rememberStepUpEnrollmentReturn();
  markDashboardConsoleSignOut();
  window.location.assign('/dashboard/login');
  throw new Error(t('commonStepUpSignInAgain'));
}

async function firstEnrollmentOptions(
  scope: WalletRequestScope,
  enrollmentProof: string,
): Promise<string> {
  const response = await stepUpOptions(scope, { kind: 'registration', enrollmentProof });
  if (response.status === 403) return returnToFreshSignIn();
  return ceremonyOptions(response);
}

/** Proves the member's presence with a passkey, for the changes of the next minutes. */
export async function verifyConsoleStepUp(scope: WalletRequestScope): Promise<void> {
  if (
    typeof PublicKeyCredential === 'undefined' ||
    typeof PublicKeyCredential.parseRequestOptionsFromJSON !== 'function'
  ) {
    throw new Error(t('commonStepUpUnsupported'));
  }
  let assertion = await stepUpOptions(scope, { kind: 'assertion' });
  if (assertion.status === 409) {
    const refusal: unknown = await parseConsoleJson(assertion);
    if (!isResponseObject(refusal) || refusal.code !== 'no_credential_registered') {
      throw new Error(t('commonStepUpNotStarted'));
    }
    const enrollmentProof = readStepUpEnrollmentProof();
    if (!enrollmentProof) returnToFreshSignIn();
    const options = PublicKeyCredential.parseCreationOptionsFromJSON(
      JSON.parse(await firstEnrollmentOptions(scope, enrollmentProof)),
    );
    await verifyStepUpCredential(
      scope,
      { kind: 'registration', enrollmentProof },
      await navigator.credentials.create({ publicKey: options }),
    );
    clearStepUpEnrollmentProof();
    assertion = await stepUpOptions(scope, { kind: 'assertion' });
  }
  const options = PublicKeyCredential.parseRequestOptionsFromJSON(
    JSON.parse(await ceremonyOptions(assertion)),
  );
  await verifyStepUpCredential(
    scope,
    { kind: 'assertion' },
    await navigator.credentials.get({ publicKey: options }),
  );
}

export type ConsoleStepUpAnswer = { readonly response: Response; readonly body: unknown };

/** Sends a request. When the server asks for fresh step-up, verifies it and sends once more. */
export async function sendWithConsoleStepUp(
  scope: WalletRequestScope,
  send: () => Promise<Response>,
): Promise<ConsoleStepUpAnswer> {
  const response = await send();
  const body: unknown = await parseConsoleJson(response);
  if (response.status !== 403 || !isResponseObject(body) || body.code !== 'step_up_required') {
    return { response, body };
  }
  await verifyConsoleStepUp(scope);
  const proven = await send();
  return { response: proven, body: await parseConsoleJson(proven) };
}

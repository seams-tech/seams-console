import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGatewayDeploymentConfig } from '../packages/wallet-console-server-ts/scripts/gateway-deployment-config.mjs';

const SCRIPT_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WALLET_TARGETS_PATH = path.join(
  SCRIPT_DIRECTORY,
  '..',
  'deployment',
  'wallet-system',
  'targets.json',
);
const DEFAULT_CONSOLE_TARGETS_PATH = path.join(
  SCRIPT_DIRECTORY,
  '..',
  'deployment',
  'console',
  'targets.json',
);

const RELEASE_IDS = Object.freeze(['staging', 'production']);
const RELEASE_NETWORKS = Object.freeze({
  staging: Object.freeze(['testnet']),
  production: Object.freeze(['testnet', 'mainnet']),
});
const BACKEND_LANE_IDS = Object.freeze([
  'staging-testnet',
  'production-testnet',
  'production-mainnet',
]);
/* A Console target is keyed by the backend lane that owns it. Since Refactor 261 the
   production mainnet Console also serves the production testnet lane (`walletLanes`). */
const CONSOLE_LANE_IDS = Object.freeze(['staging-testnet', 'production-mainnet']);
const CONSOLE_ENVIRONMENT_KEYS = Object.freeze(['dev', 'staging', 'prod']);
const FRONTEND_SITE_IDS = Object.freeze(['staging', 'production']);
const CONSOLE_FRONTEND_SITE_IDS = Object.freeze(['staging', 'production']);
export const PUBLIC_WALLET_DOCS_ORIGIN = 'https://docs.seams.sh';

export const BACKEND_COMPONENTS = Object.freeze([
  'signing-worker',
  'deriver-a',
  'deriver-b',
  'router',
  'tenant-root-control-plane',
  'wallet-runtime',
  'gateway',
  'console',
  'auth-worker',
]);

const CAPABILITY_NAMES = Object.freeze(['billing', 'sponsoredExecution', 'signingSessionSeal']);
const CAPABILITY_OWNER_NAMES = new Set(['console', 'gateway']);
const DEPLOYMENT_RESOURCE_NAMES = Object.freeze([
  'gateway',
  'router',
  'deriverA',
  'deriverB',
  'signingWorker',
  'tenantRootControlPlane',
]);
const GATEWAY_BASE_SECRET_NAMES = Object.freeze([
  'ROUTER_AB_INTERNAL_SERVICE_AUTH_SECRET',
  'ROUTER_AB_GATEWAY_TO_ROUTER_AUTH_SECRET',
  'ROUTER_AB_GATEWAY_TO_SIGNING_WORKER_PRESIGN_AUTH_SECRET',
  'LINKED_DEVICE_TARGET_DESCRIPTOR_HMAC_SECRET',
  'ROUTER_AB_CEREMONY_JWT_PRIVATE_JWK',
]);
const AMAZON_SES_SECRET_NAMES = Object.freeze([
  'EMAIL_OTP_SES_ACCESS_KEY_ID',
  'EMAIL_OTP_SES_SECRET_ACCESS_KEY',
]);

export function backendLaneIds() {
  return BACKEND_LANE_IDS;
}

export function frontendSiteIds() {
  return FRONTEND_SITE_IDS;
}

export function readDeploymentTargets() {
  const walletSource = readJsonDocument(DEFAULT_WALLET_TARGETS_PATH);
  const walletRoot = requireObject(walletSource, DEFAULT_WALLET_TARGETS_PATH);
  requireExactKeys(walletRoot, ['schemaVersion', ...RELEASE_IDS], DEFAULT_WALLET_TARGETS_PATH);
  if (walletRoot.schemaVersion !== 1) {
    throw new Error(DEFAULT_WALLET_TARGETS_PATH + '.schemaVersion must be 1');
  }
  const consoleTargets = parseConsoleTargets(readJsonDocument(DEFAULT_CONSOLE_TARGETS_PATH));
  const composedSource = composeDeploymentTargets(walletRoot, consoleTargets);
  return parseDeploymentTargets(composedSource, DEFAULT_WALLET_TARGETS_PATH, consoleTargets);
}

export function readBackendLane(laneId) {
  if (!BACKEND_LANE_IDS.includes(laneId)) {
    throw new Error('backend lane must be ' + BACKEND_LANE_IDS.join(' or '));
  }
  return readDeploymentTargets().backendLanes[laneId];
}

export function readConsoleTarget(laneId) {
  return readBackendLane(laneId).console;
}

export function readFrontendSite(siteId) {
  if (!FRONTEND_SITE_IDS.includes(siteId)) {
    throw new Error('frontend site must be ' + FRONTEND_SITE_IDS.join(' or '));
  }
  return readDeploymentTargets().frontendSites[siteId];
}

export function readConsoleFrontendSite(siteId) {
  if (!CONSOLE_FRONTEND_SITE_IDS.includes(siteId))
    throw new Error('frontend site must be staging or production');
  const document = readJsonDocument(DEFAULT_CONSOLE_TARGETS_PATH);
  parseConsoleTargets(document);
  const frontends = requireObject(document.frontends, 'Console frontends');
  requireExactKeys(frontends, CONSOLE_FRONTEND_SITE_IDS, 'Console frontends');
  const site = requireObject(frontends[siteId], `Console frontends.${siteId}`);
  const keys = ['branch', 'walletConsoleOrigin', 'walletConsolePagesProjectEnv'];
  if (Object.hasOwn(site, 'formerWalletConsoleOrigins')) keys.push('formerWalletConsoleOrigins');
  requireExactKeys(site, keys, 'Console frontend');
  return Object.freeze({
    id: siteId,
    branch: requireString(site.branch, 'Console frontend branch'),
    walletConsoleOrigin: requireHttpsOrigin(site.walletConsoleOrigin, 'Wallet Console origin'),
    formerWalletConsoleOrigins: parseFormerOrigins(
      site.formerWalletConsoleOrigins,
      'Console frontend formerWalletConsoleOrigins',
    ),
    walletConsolePagesProjectEnv: requireEnvironmentName(
      site.walletConsolePagesProjectEnv,
      'Wallet Pages project',
    ),
  });
}

/* A former host keeps its API routes. Every other request on it redirects to the
   same path on its successor. */
export function readHostRedirects(siteId) {
  const site = readFrontendSite(siteId);
  const consoles = readConsoleFrontendSite(siteId);
  const redirects = [
    ...site.formerWalletSiteOrigins.map((from) => ({ from, to: site.walletSiteOrigin })),
    ...site.formerDocsOrigins.map((from) => ({ from, to: site.docsOrigin })),
    ...consoles.formerWalletConsoleOrigins.map((from) => ({
      from,
      to: consoles.walletConsoleOrigin,
    })),
  ];
  const current = new Set([
    site.origin,
    site.walletSiteOrigin,
    site.docsOrigin,
    consoles.walletConsoleOrigin,
    ...site.lanes.flatMap((lane) => [lane.gatewayOrigin, lane.walletOrigin, lane.console?.origin]),
  ]);
  for (const { from } of redirects) {
    if (current.has(from)) throw new Error(`former origin ${from} is still a current origin`);
  }
  assertUnique(
    redirects.map(({ from }) => from),
    `${siteId} former origins`,
  );
  return Object.freeze(redirects.map((redirect) => Object.freeze(redirect)));
}

function parseFormerOrigins(value, pathName) {
  if (value === undefined) return Object.freeze([]);
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(pathName + ' must be a non-empty array when present');
  }
  return Object.freeze(
    unique(
      value.map((origin, index) => requireHttpsOrigin(origin, pathName + '[' + index + ']')),
      pathName,
    ),
  );
}

function readJsonDocument(documentPath) {
  const absolutePath = path.resolve(documentPath);
  try {
    return JSON.parse(fs.readFileSync(absolutePath, 'utf8'));
  } catch (error) {
    throw new Error(
      'Unable to read deployment targets ' + absolutePath + ': ' + formatError(error),
    );
  }
}

function parseConsoleTargets(value) {
  const root = requireObject(value, DEFAULT_CONSOLE_TARGETS_PATH);
  requireExactKeys(root, ['schemaVersion', 'lanes', 'frontends'], DEFAULT_CONSOLE_TARGETS_PATH);
  if (root.schemaVersion !== 1) {
    throw new Error(DEFAULT_CONSOLE_TARGETS_PATH + '.schemaVersion must be 1');
  }
  const lanes = requireObject(root.lanes, DEFAULT_CONSOLE_TARGETS_PATH + '.lanes');
  requireExactKeys(lanes, CONSOLE_LANE_IDS, DEFAULT_CONSOLE_TARGETS_PATH + '.lanes');
  return Object.freeze(
    Object.fromEntries(
      CONSOLE_LANE_IDS.map((laneId) => [laneId, parseConsoleTarget(lanes[laneId], laneId)]),
    ),
  );
}

function parseConsoleTarget(value, laneId) {
  const targetPath = DEFAULT_CONSOLE_TARGETS_PATH + '.lanes.' + laneId;
  const target = requireObject(value, targetPath);
  const keys = [
    'environment',
    'origin',
    'siteOrigin',
    'workerName',
    'database',
    'emailDelivery',
    'billing',
  ];
  if (Object.hasOwn(target, 'placementRegion')) keys.push('placementRegion');
  if (Object.hasOwn(target, 'platformSupportEmails')) keys.push('platformSupportEmails');
  if (Object.hasOwn(target, 'walletLanes')) keys.push('walletLanes');
  requireExactKeys(target, keys, targetPath);
  const database = requireObject(target.database, targetPath + '.database');
  requireExactKeys(database, ['name', 'id'], targetPath + '.database');
  const billing = requireObject(target.billing, targetPath + '.billing');
  requireExactKeys(billing, ['enabled', 'secrets'], targetPath + '.billing');
  if (billing.enabled !== true) {
    throw new Error(targetPath + '.billing.enabled must be true');
  }
  return Object.freeze({
    laneId,
    walletServiceDeploymentId: laneId,
    environment: requireResourceName(target.environment, targetPath + '.environment'),
    origin: requireHttpsOrigin(target.origin, targetPath + '.origin'),
    siteOrigin: requireHttpsOrigin(target.siteOrigin, targetPath + '.siteOrigin'),
    workerName: requireResourceName(target.workerName, targetPath + '.workerName'),
    ...(Object.hasOwn(target, 'placementRegion')
      ? {
          placementRegion: requirePattern(
            target.placementRegion,
            /^(?:aws|gcp|azure):[a-z0-9-]+$/u,
            targetPath + '.placementRegion',
          ),
        }
      : {}),
    database: Object.freeze({
      name: requireResourceName(database.name, targetPath + '.database.name'),
      id: requirePattern(
        database.id,
        /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u,
        targetPath + '.database.id',
      ),
    }),
    emailDelivery: parseConsoleEmailDelivery(target.emailDelivery, targetPath + '.emailDelivery'),
    ...(Object.hasOwn(target, 'platformSupportEmails')
      ? {
          platformSupportEmails: parsePlatformSupportEmails(
            target.platformSupportEmails,
            targetPath + '.platformSupportEmails',
          ),
        }
      : {}),
    billing: Object.freeze({
      enabled: true,
      owner: 'console',
      secrets: parseSecretNames(billing.secrets, targetPath + '.billing.secrets'),
    }),
    walletLanes: Object.hasOwn(target, 'walletLanes')
      ? parseConsoleWalletLanes(target.walletLanes, laneId, targetPath + '.walletLanes')
      : null,
  });
}

/* The Wallet lanes of a Console that serves more than one (Refactor 261). The first is the
   owner lane; the network of an environment decides its lane, so no key has two lanes. A
   Console without the list serves only its owner lane, with every environment. */
function parseConsoleWalletLanes(value, ownerLaneId, pathName) {
  if (!Array.isArray(value) || value.length < 2) {
    throw new Error(pathName + ' must list the owner lane and at least one other lane');
  }
  const lanes = value.map((entry, index) => {
    const entryPath = pathName + '[' + index + ']';
    const lane = requireObject(entry, entryPath);
    requireExactKeys(lane, ['lane', 'environmentKeys'], entryPath);
    const laneId = requireString(lane.lane, entryPath + '.lane');
    if (!BACKEND_LANE_IDS.includes(laneId)) throw new Error(entryPath + '.lane is unknown');
    if (!Array.isArray(lane.environmentKeys) || lane.environmentKeys.length === 0) {
      throw new Error(entryPath + '.environmentKeys must be a non-empty list');
    }
    for (const key of lane.environmentKeys) {
      if (!CONSOLE_ENVIRONMENT_KEYS.includes(key)) {
        throw new Error(entryPath + '.environmentKeys must contain only dev, staging and prod');
      }
    }
    return Object.freeze({
      laneId,
      environmentKeys: Object.freeze(unique(lane.environmentKeys, entryPath + '.environmentKeys')),
    });
  });
  if (lanes[0].laneId !== ownerLaneId) throw new Error(pathName + '[0] must be ' + ownerLaneId);
  assertUnique(
    lanes.map((lane) => lane.laneId),
    pathName + ' lanes',
  );
  assertUnique(
    lanes.flatMap((lane) => lane.environmentKeys),
    pathName + ' environment keys',
  );
  return Object.freeze(lanes);
}

/* The Console that serves a backend lane: its own, or the Console that lists it. */
function consoleTargetForLane(consoleTargets, laneId) {
  if (consoleTargets[laneId]) return consoleTargets[laneId];
  const serving = Object.values(consoleTargets).filter((target) =>
    target.walletLanes?.some((lane) => lane.laneId === laneId),
  );
  if (serving.length !== 1)
    throw new Error('backend lane ' + laneId + ' needs exactly one Console');
  return serving[0];
}

// Platform support accounts reach the audited Platform billing tools (support
// credits, debits, refunds) for every organisation of the lane.
function parsePlatformSupportEmails(value, pathName) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(pathName + ' must be a non-empty list of email addresses');
  }
  const emails = value.map((email, index) =>
    requireEmailAddress(email, pathName + '[' + index + ']').toLowerCase(),
  );
  if (new Set(emails).size !== emails.length) throw new Error(pathName + ' repeats an address');
  return Object.freeze(emails);
}

function parseConsoleEmailDelivery(value, pathName) {
  const delivery = requireObject(value, pathName);
  const kind = requireString(delivery.kind, pathName + '.kind');
  if (kind === 'capture') {
    requireExactKeys(delivery, ['kind'], pathName);
    return Object.freeze({ kind });
  }
  if (kind === 'resend') {
    requireExactKeys(delivery, ['kind', 'fromAddress'], pathName);
    return Object.freeze({
      kind,
      fromAddress: requireEmailAddress(delivery.fromAddress, pathName + '.fromAddress'),
    });
  }
  throw new Error(pathName + '.kind must be capture or resend');
}

function composeDeploymentTargets(walletRoot, consoleTargets) {
  const composed = structuredClone({
    staging: walletRoot.staging,
    production: walletRoot.production,
  });
  for (const laneId of BACKEND_LANE_IDS) {
    const consoleTarget = consoleTargetForLane(consoleTargets, laneId);
    const [releaseId, network] = splitLaneId(laneId);
    const release = composed[releaseId];
    const lane = release.lanes[network];
    lane.resources.gateway.consoleD1Name = consoleTarget.database.name;
    lane.capabilities.billing = consoleTarget.billing;
    if (lane.provisioning.kind === 'provisioned') {
      lane.provisioning.gatewayDeploymentConfig.resources.consoleD1 = consoleTarget.database;
    }
  }
  return composed;
}

function splitLaneId(laneId) {
  if (laneId === 'staging-testnet') return ['staging', 'testnet'];
  if (laneId === 'production-testnet') return ['production', 'testnet'];
  if (laneId === 'production-mainnet') return ['production', 'mainnet'];
  throw new Error('Unsupported backend lane: ' + laneId);
}

export function parseDeploymentTargets(
  value,
  sourceName = 'deployment targets',
  consoleTargets = undefined,
) {
  let source = value;
  const document = requireObject(value, sourceName);
  if (Object.hasOwn(document, 'schemaVersion')) {
    requireExactKeys(document, ['schemaVersion', ...RELEASE_IDS], sourceName);
    if (document.schemaVersion !== 1) throw new Error(sourceName + '.schemaVersion must be 1');
    consoleTargets ??= parseConsoleTargets(readJsonDocument(DEFAULT_CONSOLE_TARGETS_PATH));
    source = composeDeploymentTargets(document, consoleTargets);
  }
  const root = requireObject(source, sourceName);
  requireExactKeys(root, RELEASE_IDS, sourceName);
  const releases = {};
  const backendLanes = {};
  const frontendSites = {};
  for (const releaseId of RELEASE_IDS) {
    const release = parseRelease(root[releaseId], releaseId, consoleTargets);
    releases[releaseId] = release;
    frontendSites[releaseId] = release.site;
    for (const lane of Object.values(release.lanes)) backendLanes[lane.id] = lane;
  }
  const sites = Object.values(frontendSites);
  assertUniqueSiteOrigins(sites);
  assertUnique(
    sites.map((site) => site.origin),
    'frontend application origins',
  );
  assertUniqueLaneOrigins(Object.values(backendLanes));
  assertUniqueResourceNames(Object.values(backendLanes));
  assertUniqueProvisionedIdentities(Object.values(backendLanes));
  return Object.freeze({
    releases: Object.freeze(releases),
    backendLanes: Object.freeze(backendLanes),
    frontendSites: Object.freeze(frontendSites),
  });
}

export function gatewaySecretNames(lane) {
  const names = [...GATEWAY_BASE_SECRET_NAMES];
  if (
    lane.release === 'production' &&
    (lane.emailOtpDelivery.kind === 'demo_code_response' ||
      lane.emailOtpDelivery.provider.kind !== 'resend')
  ) {
    names.push('RESEND_API_KEY');
  }
  if (lane.emailOtpDelivery.kind !== 'demo_code_response') {
    names.push(...emailOtpProviderSecretNames(lane.emailOtpDelivery.provider));
  }
  for (const capabilityName of CAPABILITY_NAMES) {
    const capability = lane.capabilities[capabilityName];
    if (capability.enabled && capability.owner === 'gateway') names.push(...capability.secrets);
  }
  const verifier = speakToSignVerifierOf(lane);
  if (verifier) {
    // The summary route of a note asks NEAR AI with its own key.
    names.push(...VERIFIER_BACKEND_SECRET_NAMES[verifier.backend], 'SPEAK_TO_SIGN_NEAR_AI_API_KEY');
  }
  return unique(names, 'gateway secret requirements');
}

/* The secret of each Speak-to-Sign verifier backend: SaySo's API key, or the key that pays
   OutLayer. */
const VERIFIER_BACKEND_SECRET_NAMES = Object.freeze({
  sayso: Object.freeze(['SAYSO_API_KEY']),
  outlayer: Object.freeze(['SPEAK_TO_SIGN_OUTLAYER_PAYMENT_KEY']),
});

/**
 * The verifier secrets that a Gateway or Wallet Runtime of the lane must not hold: those of the
 * other backends. A deploy adds secrets and never deletes one, and a Gateway with one backend's
 * setting beside another's stops at start, so the deploy deletes them first.
 */
export function retiredGatewaySecretNames(lane) {
  const required = new Set(gatewaySecretNames(lane));
  return Object.values(VERIFIER_BACKEND_SECRET_NAMES)
    .flat()
    .filter((name) => !required.has(name));
}

function speakToSignVerifierOf(lane) {
  return lane.provisioning.kind === 'provisioned'
    ? lane.provisioning.gatewayDeploymentConfig.optional.speakToSignVerifier
    : null;
}

export function consoleSecretNames(lane) {
  const names = [
    'CONSOLE_SESSION_HMAC_SECRET',
    'CONSOLE_EMAIL_INVITATION_SECRET_KEY_B64U',
    'CONSOLE_WEBHOOK_SECRET_KEY_B64U',
    'TENANT_ROOT_GRANT_AUTHORITY_SIGNING_KEY_ID',
    'TENANT_ROOT_GRANT_AUTHORITY_SIGNING_SEED',
    'STRIPE_API_SK',
    'STRIPE_WEBHOOK_SECRET',
  ];
  if (lane.release === 'production') names.push('RESEND_API_KEY');
  // Each later lane of a shared Console signs tenant-root grants with its own key, the one
  // its role Workers trust (Refactor 261).
  for (const entry of lane.console?.walletLanes?.slice(1) ?? []) {
    names.push(...consoleLaneGrantSecretNames(entry.laneId));
  }
  return unique(names, 'console secret requirements');
}

export function consoleLaneGrantSecretNames(laneId) {
  const [, network] = splitLaneId(laneId);
  const prefix = `${network.toUpperCase()}_LANE_`;
  return [
    `${prefix}TENANT_ROOT_GRANT_AUTHORITY_SIGNING_KEY_ID`,
    `${prefix}TENANT_ROOT_GRANT_AUTHORITY_SIGNING_SEED`,
  ];
}

export function tenantRootManagedBackupConfig(lane, role) {
  const prefix = {
    a: 'DERIVER_A',
    b: 'DERIVER_B',
  }[role];
  if (!prefix) throw new Error('tenant-root deriver role must be a or b');

  const stem = `${prefix}_TENANT_ROOT_MANAGED_BACKUP`;
  const common = {
    providerIdEnvironmentName: `${stem}_PROVIDER_ID`,
    keyVersionEnvironmentName: `${stem}_KEY_VERSION`,
  };
  if (lane.network === 'mainnet') {
    return Object.freeze({
      ...common,
      kind: 'google_cloud_kms',
      expectedProviderId: `google-cloud-kms-deriver-${role}-v1`,
      credentialsSecretName: `${stem}_GOOGLE_CREDENTIALS_JSON`,
      credentialsBindingEnvironmentName: `${stem}_GOOGLE_CREDENTIALS_JSON_BINDING`,
    });
  }
  return Object.freeze({
    ...common,
    kind: 'hpke',
    privateSecretName: `${stem}_HPKE_PRIVATE_KEY`,
    publicEnvironmentName: `${stem}_HPKE_PUBLIC_KEY`,
    privateBindingEnvironmentName: `${stem}_HPKE_PRIVATE_KEY_BINDING`,
  });
}

export function tenantRootManagedBackupSecretNames(lane, role) {
  const config = tenantRootManagedBackupConfig(lane, role);
  return config.kind === 'google_cloud_kms'
    ? [config.credentialsSecretName]
    : [config.privateSecretName];
}

function emailOtpProviderSecretNames(provider) {
  switch (provider.kind) {
    case 'resend':
      return ['RESEND_API_KEY'];
    case 'amazon_ses':
      return AMAZON_SES_SECRET_NAMES;
    default:
      throw new Error('Unsupported Email OTP provider: ' + provider.kind);
  }
}

export function componentSecretNames(lane, component) {
  switch (component) {
    case 'gateway':
    case 'wallet-runtime':
      return gatewaySecretNames(lane);
    case 'console':
      return consoleSecretNames(lane);
    case 'auth-worker':
      return ['AUTH_TOKEN_SIGNING_JWK', 'AUTH_EMAIL_CODE_SECRET', 'RESEND_API_KEY'];
    case 'signing-worker':
      return [
        'ROUTER_AB_ROUTER_TO_SIGNING_WORKER_ECDSA_AUTH_SECRET',
        'ROUTER_AB_GATEWAY_TO_SIGNING_WORKER_PRESIGN_AUTH_SECRET',
        'ROUTER_AB_INTERNAL_SERVICE_AUTH_SECRET',
        'SIGNING_WORKER_SERVER_OUTPUT_HPKE_PRIVATE_KEY',
        'SIGNING_WORKER_PRIVATE_D1_KEK',
      ];
    case 'deriver-a':
      return [
        'ROUTER_AB_INTERNAL_SERVICE_AUTH_SECRET',
        'DERIVER_A_ENVELOPE_HPKE_PRIVATE_KEY',
        'DERIVER_A_ROLE_PRIVATE_D1_KEK',
        'DERIVER_A_TENANT_ROOT_ONLINE_HPKE_PRIVATE_KEY',
        ...tenantRootManagedBackupSecretNames(lane, 'a'),
        'DERIVER_A_TENANT_ROOT_CREATION_SIGNING_KEY',
      ];
    case 'deriver-b':
      return [
        'ROUTER_AB_INTERNAL_SERVICE_AUTH_SECRET',
        'DERIVER_B_ENVELOPE_HPKE_PRIVATE_KEY',
        'DERIVER_B_ROLE_PRIVATE_D1_KEK',
        'DERIVER_B_TENANT_ROOT_ONLINE_HPKE_PRIVATE_KEY',
        ...tenantRootManagedBackupSecretNames(lane, 'b'),
        'DERIVER_B_TENANT_ROOT_CREATION_SIGNING_KEY',
      ];
    case 'router':
      return [
        'ROUTER_AB_ROUTER_TO_SIGNING_WORKER_ECDSA_AUTH_SECRET',
        'ROUTER_AB_INTERNAL_SERVICE_AUTH_SECRET',
        'ROUTER_AB_GATEWAY_TO_ROUTER_AUTH_SECRET',
      ];
    case 'tenant-root-control-plane':
      return [
        'ROUTER_AB_INTERNAL_SERVICE_AUTH_SECRET',
        'TENANT_ROOT_CONTROL_PLANE_ISSUER_SIGNING_KEY',
      ];
    default:
      throw new Error('Unsupported backend component: ' + component);
  }
}

function parseRelease(value, releaseId, consoleTargets) {
  const releasePath = releaseId;
  const release = requireObject(value, releasePath);
  requireExactKeys(release, ['branch', 'site', 'lanes'], releasePath);
  const branch = requirePattern(release.branch, /^[a-z0-9._/-]+$/u, releasePath + '.branch');
  const expectedBranch = releaseId === 'staging' ? 'dev' : 'main';
  if (branch !== expectedBranch) {
    throw new Error(releasePath + '.branch must be ' + expectedBranch);
  }
  const site = parseSite(release.site, releaseId, branch);
  const laneRoot = requireObject(release.lanes, releasePath + '.lanes');
  const networks = RELEASE_NETWORKS[releaseId];
  requireExactKeys(laneRoot, networks, releasePath + '.lanes');
  const lanes = {};
  for (const network of networks) {
    const laneId = releaseId + '-' + network;
    lanes[network] = parseBackendLane(
      laneRoot[network],
      laneId,
      releaseId,
      network,
      branch,
      site,
      consoleTargets ? consoleTargetForLane(consoleTargets, laneId) : undefined,
    );
  }
  const frontendSite = Object.freeze({
    ...site,
    lanes: Object.freeze(Object.values(lanes)),
  });
  return Object.freeze({
    id: releaseId,
    branch,
    site: frontendSite,
    lanes: Object.freeze(lanes),
  });
}

function parseSite(value, releaseId, branch) {
  const sitePath = releaseId + '.site';
  const site = requireObject(value, sitePath);
  requireExactKeys(
    site,
    [
      'origin',
      'walletSiteOrigin',
      'googleOidcClientId',
      'defaultNetwork',
      'availableNetworks',
      'walletSitePagesProjectEnv',
      'docsPagesProjectEnv',
      ...['formerWalletSiteOrigins', 'formerDocsOrigins'].filter((key) => Object.hasOwn(site, key)),
    ],
    sitePath,
  );
  const availableNetworks = parseNetworkNames(
    site.availableNetworks,
    sitePath + '.availableNetworks',
  );
  const expectedNetworks = RELEASE_NETWORKS[releaseId];
  requireExactArrayValues(availableNetworks, expectedNetworks, sitePath + '.availableNetworks');
  const defaultNetwork = requireString(site.defaultNetwork, sitePath + '.defaultNetwork');
  if (!availableNetworks.includes(defaultNetwork)) {
    throw new Error(sitePath + '.defaultNetwork must be one of ' + availableNetworks.join(', '));
  }
  const walletSiteOrigin = requireHttpsOrigin(
    site.walletSiteOrigin,
    sitePath + '.walletSiteOrigin',
  );
  return Object.freeze({
    id: releaseId,
    release: releaseId,
    branch,
    origin: requireHttpsOrigin(site.origin, sitePath + '.origin'),
    walletSiteOrigin,
    formerWalletSiteOrigins: parseFormerOrigins(
      site.formerWalletSiteOrigins,
      sitePath + '.formerWalletSiteOrigins',
    ),
    docsOrigin: PUBLIC_WALLET_DOCS_ORIGIN,
    formerDocsOrigins: parseFormerOrigins(site.formerDocsOrigins, sitePath + '.formerDocsOrigins'),
    googleOidcClientId: requirePattern(
      site.googleOidcClientId,
      /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/u,
      sitePath + '.googleOidcClientId',
    ),
    defaultNetwork,
    availableNetworks: Object.freeze(availableNetworks),
    walletSitePagesProjectEnv: requireEnvironmentName(
      site.walletSitePagesProjectEnv,
      sitePath + '.walletSitePagesProjectEnv',
    ),
    docsPagesProjectEnv: requireEnvironmentName(
      site.docsPagesProjectEnv,
      sitePath + '.docsPagesProjectEnv',
    ),
  });
}

function parseBackendLane(value, laneId, releaseId, network, branch, site, consoleTarget) {
  const lanePath = releaseId + '.lanes.' + network;
  const lane = requireObject(value, lanePath);
  requireExactKeys(
    lane,
    [
      'gatewayOrigin',
      'walletOrigin',
      'walletPagesProjectEnv',
      'emailOtpDelivery',
      'resources',
      'capabilities',
      'provisioning',
    ],
    lanePath,
  );
  const walletOrigin = requireHttpsOrigin(lane.walletOrigin, lanePath + '.walletOrigin');
  const parsed = Object.freeze({
    id: laneId,
    release: releaseId,
    network,
    branch,
    site,
    applicationOrigin: site.walletSiteOrigin,
    // A former Wallet site host only redirects, but a page loaded before the move can
    // still call the Gateway, so it stays allowed. The company site (`site.origin`) holds no
    // Wallet code, so it is only a link target and may not call the Gateway.
    allowedOrigins: Object.freeze([
      site.walletSiteOrigin,
      ...site.formerWalletSiteOrigins,
      walletOrigin,
    ]),
    console: consoleTarget,
    gatewayOrigin: requireHttpsOrigin(lane.gatewayOrigin, lanePath + '.gatewayOrigin'),
    walletOrigin,
    walletPagesProjectEnv: requireEnvironmentName(
      lane.walletPagesProjectEnv,
      lanePath + '.walletPagesProjectEnv',
    ),
    emailOtpDelivery: parseEmailOtpDelivery(lane.emailOtpDelivery, lanePath + '.emailOtpDelivery'),
    resources: parseResources(lane.resources, lanePath + '.resources'),
    capabilities: parseCapabilities(lane.capabilities, lanePath + '.capabilities'),
    provisioning: parseProvisioning(lane.provisioning, laneId, network, lanePath + '.provisioning'),
  });
  assertLaneOrigins(parsed);
  if (parsed.provisioning.kind === 'provisioned') {
    assertGatewayDeploymentConfigMatchesLane(parsed);
  }
  if (consoleTarget) assertConsoleTargetMatchesLane(parsed, consoleTarget);
  return parsed;
}

function assertConsoleTargetMatchesLane(lane, consoleTarget) {
  const config = lane.provisioning.gatewayDeploymentConfig;
  const ownerLaneId = consoleTarget.laneId;
  const expectedEnvironment = {
    'staging-testnet': 'staging-console',
    'production-mainnet': 'production-console',
  }[ownerLaneId];
  const servedLane =
    ownerLaneId === lane.id ||
    (consoleTarget.walletLanes?.some((entry) => entry.laneId === lane.id) ?? false);
  const [ownerRelease] = splitLaneId(ownerLaneId);
  if (
    !servedLane ||
    ownerRelease !== lane.release ||
    consoleTarget.environment !== expectedEnvironment ||
    consoleTarget.origin !== readConsoleFrontendSite(lane.site.id).walletConsoleOrigin ||
    consoleTarget.siteOrigin !== lane.site.walletSiteOrigin ||
    (ownerLaneId === lane.id &&
      consoleTarget.workerName !==
        lane.resources.gateway.workerName.replace('gateway', 'console')) ||
    consoleTarget.database.name !== lane.resources.gateway.consoleD1Name ||
    consoleTarget.database.id !== config.resources.consoleD1.id ||
    consoleTarget.billing.enabled !== lane.capabilities.billing.enabled ||
    consoleTarget.billing.owner !== lane.capabilities.billing.owner ||
    consoleTarget.billing.secrets.join(',') !== lane.capabilities.billing.secrets.join(',')
  ) {
    throw new Error('Console target does not match backend lane ' + lane.id);
  }
}

function parseProvisioning(value, laneId, network, provisioningPath) {
  const provisioning = requireObject(value, provisioningPath);
  const expectedRuntimeProfile = runtimeProfileForLane(laneId, network);
  const kind = requireString(provisioning.kind, provisioningPath + '.kind');
  if (kind === 'provisioned') {
    requireExactKeys(provisioning, ['kind', 'gatewayDeploymentConfig'], provisioningPath);
    const gatewayDeploymentConfig = parseGatewayDeploymentConfig(
      JSON.stringify(provisioning.gatewayDeploymentConfig),
      laneId,
    );
    if (gatewayDeploymentConfig.runtimeProfile.kind !== expectedRuntimeProfile) {
      throw new Error(
        provisioningPath +
          '.gatewayDeploymentConfig runtime profile must be ' +
          expectedRuntimeProfile,
      );
    }
    return Object.freeze({ kind, gatewayDeploymentConfig });
  }
  if (kind === 'pending') {
    requireExactKeys(
      provisioning,
      ['kind', 'runtimeProfileKind', 'requiredValues'],
      provisioningPath,
    );
    const runtimeProfileKind = requireString(
      provisioning.runtimeProfileKind,
      provisioningPath + '.runtimeProfileKind',
    );
    if (runtimeProfileKind !== expectedRuntimeProfile) {
      throw new Error(provisioningPath + '.runtimeProfileKind must be ' + expectedRuntimeProfile);
    }
    return Object.freeze({
      kind,
      runtimeProfileKind,
      requiredValues: parseRequiredValues(
        provisioning.requiredValues,
        provisioningPath + '.requiredValues',
      ),
    });
  }
  throw new Error(provisioningPath + '.kind must be pending or provisioned');
}

function runtimeProfileForLane(laneId, network) {
  if (network === 'mainnet') return 'mainnet_service';
  return 'testnet_live_demo';
}

function assertLaneOrigins(lane) {
  if (lane.provisioning.kind !== 'provisioned') return;
  const configOrigins = lane.provisioning.gatewayDeploymentConfig.origins;
  const expectedCors = [...lane.allowedOrigins].sort();
  const actualCors = [...configOrigins.allowedCors].sort();
  if (
    configOrigins.gateway !== lane.gatewayOrigin ||
    actualCors.length !== expectedCors.length ||
    actualCors.some((origin, index) => origin !== expectedCors[index])
  ) {
    throw new Error('Gateway origins do not match backend lane ' + lane.id);
  }
}

function assertGatewayDeploymentConfigMatchesLane(lane) {
  const config = lane.provisioning.gatewayDeploymentConfig;
  const resources = lane.resources;
  if (config.runtimeProfile.emailOtpDelivery.kind !== lane.emailOtpDelivery.kind) {
    throw new Error('Gateway email OTP delivery does not match backend lane ' + lane.id);
  }
  if (config.optional.googleOidcClientId !== lane.site.googleOidcClientId) {
    throw new Error('Gateway Google OIDC client does not match frontend site ' + lane.site.id);
  }
  // Speak-to-Sign runs on staging-testnet only. A production lane gets a verifier only after
  // the word, speaker and time gates of the verifier pass on it.
  if (config.optional.speakToSignVerifier && lane.id !== 'staging-testnet') {
    throw new Error('Speak-to-Sign verifier is allowed only on staging-testnet, not ' + lane.id);
  }
  if (
    config.resources.workerName !== resources.gateway.workerName ||
    config.resources.consoleD1.name !== resources.gateway.consoleD1Name ||
    config.serviceNames.mpcRouter !== resources.router.workerName ||
    config.serviceNames.deriverA !== resources.deriverA.workerName ||
    config.serviceNames.deriverB !== resources.deriverB.workerName ||
    config.serviceNames.signingWorker !== resources.signingWorker.workerName
  ) {
    throw new Error('gatewayDeploymentConfig does not match backend lane ' + lane.id);
  }
}

function parseEmailOtpDelivery(value, pathName) {
  const delivery = requireObject(value, pathName);
  const kind = requireString(delivery.kind, pathName + '.kind');
  if (kind === 'demo_code_response') {
    requireExactKeys(delivery, ['kind'], pathName);
    return Object.freeze({ kind });
  }
  if (kind === 'email_provider' || kind === 'provider_and_demo_code') {
    requireExactKeys(delivery, ['kind', 'provider'], pathName);
    return Object.freeze({
      kind,
      provider: parseEmailOtpProvider(delivery.provider, pathName + '.provider'),
    });
  }
  throw new Error(
    pathName + '.kind must be demo_code_response, email_provider, or provider_and_demo_code',
  );
}

function parseEmailOtpProvider(value, pathName) {
  const provider = requireObject(value, pathName);
  const kind = requireString(provider.kind, pathName + '.kind');
  if (kind === 'resend') {
    requireExactKeys(provider, ['kind', 'fromAddress'], pathName);
    return Object.freeze({
      kind,
      fromAddress: requireEmailAddress(provider.fromAddress, pathName + '.fromAddress'),
    });
  }
  if (kind === 'amazon_ses') {
    requireExactKeys(provider, ['kind', 'region', 'fromAddress'], pathName);
    return Object.freeze({
      kind,
      region: requirePattern(
        provider.region,
        /^[a-z]{2}(?:-gov)?-[a-z]+-\d+$/u,
        pathName + '.region',
      ),
      fromAddress: requireEmailAddress(provider.fromAddress, pathName + '.fromAddress'),
    });
  }
  throw new Error(pathName + '.kind must be resend or amazon_ses');
}

function requireEmailAddress(value, pathName) {
  return requirePattern(value, /^[^\s@]+@[^\s@]+\.[^\s@]+$/u, pathName);
}

function parseResources(value, pathName) {
  const resources = requireObject(value, pathName);
  requireExactKeys(resources, DEPLOYMENT_RESOURCE_NAMES, pathName);
  return Object.freeze({
    gateway: parseGatewayResource(resources.gateway, pathName + '.gateway'),
    router: parseWorkerResource(resources.router, pathName + '.router'),
    deriverA: parseWorkerResource(resources.deriverA, pathName + '.deriverA'),
    deriverB: parseWorkerResource(resources.deriverB, pathName + '.deriverB'),
    signingWorker: parseWorkerResource(resources.signingWorker, pathName + '.signingWorker'),
    tenantRootControlPlane: parseWorkerResource(
      resources.tenantRootControlPlane,
      pathName + '.tenantRootControlPlane',
    ),
  });
}

function parseGatewayResource(value, pathName) {
  const resource = requireObject(value, pathName);
  requireExactKeys(resource, ['workerName', 'consoleD1Name'], pathName);
  return Object.freeze({
    workerName: requireResourceName(resource.workerName, pathName + '.workerName'),
    consoleD1Name: requireResourceName(resource.consoleD1Name, pathName + '.consoleD1Name'),
  });
}

function parseWorkerResource(value, pathName) {
  const resource = requireObject(value, pathName);
  const keys = ['workerName', 'configPath', 'deploymentEnvironment'];
  if (Object.hasOwn(resource, 'placementRegion')) keys.push('placementRegion');
  if (Object.hasOwn(resource, 'd1PrimaryColo')) keys.push('d1PrimaryColo');
  requireExactKeys(resource, keys, pathName);
  return Object.freeze({
    workerName: requireResourceName(resource.workerName, pathName + '.workerName'),
    configPath: requireRelativePath(resource.configPath, pathName + '.configPath'),
    deploymentEnvironment: parseDeploymentEnvironment(
      resource.deploymentEnvironment,
      pathName + '.deploymentEnvironment',
    ),
    ...(Object.hasOwn(resource, 'placementRegion')
      ? {
          placementRegion: requirePattern(
            resource.placementRegion,
            /^(aws|gcp|azure):[a-z0-9-]+$/u,
            pathName + '.placementRegion',
          ),
        }
      : {}),
    ...(Object.hasOwn(resource, 'd1PrimaryColo')
      ? {
          d1PrimaryColo: requirePattern(
            resource.d1PrimaryColo,
            /^[A-Z0-9]{3}$/u,
            pathName + '.d1PrimaryColo',
          ),
        }
      : {}),
  });
}

function parseDeploymentEnvironment(value, pathName) {
  const environment = requireObject(value, pathName);
  const kind = requireString(environment.kind, pathName + '.kind');
  if (kind === 'default') {
    requireExactKeys(environment, ['kind'], pathName);
    return Object.freeze({ kind });
  }
  if (kind === 'named') {
    requireExactKeys(environment, ['kind', 'name'], pathName);
    return Object.freeze({
      kind,
      name: requirePattern(environment.name, /^[a-z0-9._/-]+$/u, pathName + '.name'),
    });
  }
  throw new Error(pathName + '.kind must be default or named');
}

function parseCapabilities(value, pathName) {
  const capabilities = requireObject(value, pathName);
  requireExactKeys(capabilities, CAPABILITY_NAMES, pathName);
  const parsed = {};
  const ownedSecrets = new Map();
  for (const capabilityName of CAPABILITY_NAMES) {
    const capabilityPath = pathName + '.' + capabilityName;
    const capability = requireObject(capabilities[capabilityName], capabilityPath);
    requireExactKeys(capability, ['enabled', 'owner', 'secrets'], capabilityPath);
    if (typeof capability.enabled !== 'boolean') {
      throw new Error(capabilityPath + '.enabled must be a boolean');
    }
    const owner = requireString(capability.owner, capabilityPath + '.owner');
    if (!CAPABILITY_OWNER_NAMES.has(owner)) {
      throw new Error(capabilityPath + '.owner must be console or gateway');
    }
    const secrets = parseSecretNames(capability.secrets, capabilityPath + '.secrets');
    for (const secret of secrets) {
      const previousOwner = ownedSecrets.get(secret);
      if (previousOwner !== undefined) {
        throw new Error(
          'secret ' + secret + ' has duplicate ownership: ' + previousOwner + ' and ' + owner,
        );
      }
      ownedSecrets.set(secret, owner);
    }
    parsed[capabilityName] = Object.freeze({ enabled: capability.enabled, owner, secrets });
  }
  return Object.freeze(parsed);
}

function parseSecretNames(value, pathName) {
  if (!Array.isArray(value)) throw new Error(pathName + ' must be an array');
  return Object.freeze(
    unique(
      value.map((item, index) => requireSecretName(item, pathName + '[' + index + ']')),
      pathName,
    ),
  );
}

function parseRequiredValues(value, pathName) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(pathName + ' must be a non-empty array');
  }
  return Object.freeze(
    unique(
      value.map((item, index) => requireEnvironmentName(item, pathName + '[' + index + ']')),
      pathName,
    ),
  );
}

function assertUniqueSiteOrigins(sites) {
  assertUnique(
    sites.map((site) => site.origin),
    'frontend site origins',
  );
  assertUnique(
    [...sites.map((site) => site.origin), ...new Set(sites.map((site) => site.docsOrigin))],
    'frontend site and docs origins',
  );
}

function assertUniqueLaneOrigins(lanes) {
  const gatewayOrigins = lanes.map((lane) => lane.gatewayOrigin);
  assertUnique(
    [...gatewayOrigins, ...lanes.map((lane) => lane.walletOrigin)],
    'backend lane origins',
  );
  const walletOrigins = new Set(lanes.map((lane) => lane.walletOrigin));
  for (const origin of gatewayOrigins) {
    if (walletOrigins.has(origin)) {
      throw new Error('gateway origin ' + origin + ' must not equal a hosted wallet origin');
    }
  }
  const siteOrigins = new Set(lanes.flatMap((lane) => [lane.site.origin, lane.site.docsOrigin]));
  for (const origin of [...gatewayOrigins, ...walletOrigins]) {
    if (siteOrigins.has(origin)) {
      throw new Error('backend origin ' + origin + ' must not equal a frontend site origin');
    }
  }
}

function assertUniqueResourceNames(lanes) {
  const names = [];
  for (const lane of lanes) {
    names.push(
      lane.resources.gateway.workerName,
      lane.resources.router.workerName,
      lane.resources.deriverA.workerName,
      lane.resources.deriverB.workerName,
      lane.resources.signingWorker.workerName,
      lane.resources.tenantRootControlPlane.workerName,
    );
  }
  // Lanes that share a Console share its database (Refactor 261).
  names.push(...new Set(lanes.map((lane) => lane.resources.gateway.consoleD1Name)));
  for (const lane of lanes) {
    if (lane.provisioning.kind !== 'provisioned') continue;
    for (const resource of Object.values(
      lane.provisioning.gatewayDeploymentConfig.resources.regions,
    )) {
      if (resource.workerName !== lane.resources.gateway.workerName)
        names.push(resource.workerName);
      names.push(resource.workerName.replace('gateway', 'wallet-runtime'), resource.signerD1.name);
    }
  }
  assertUnique(names, 'backend resource names');
}

function regionalDatabaseIds(lane) {
  const ids = [];
  for (const resource of Object.values(
    lane.provisioning.gatewayDeploymentConfig.resources.regions,
  )) {
    if (resource.signerD1.kind === 'allocated') ids.push(resource.signerD1.id);
  }
  return ids;
}

function assertUniqueProvisionedIdentities(lanes) {
  const provisioned = lanes.filter((lane) => lane.provisioning.kind === 'provisioned');
  /* One account store per Console: the lanes of one Console share its database and its
     namespace (Refactor 261). Tenants of different Consoles never share an organisation or a
     project; the lanes of one Console may. */
  const accounts = new Map();
  for (const lane of provisioned) {
    const config = lane.provisioning.gatewayDeploymentConfig;
    const store = accounts.get(lane.console.laneId) ?? {
      database: config.resources.consoleD1.id,
      namespace: config.tenant.namespace,
      orgIds: new Set(),
      projectIds: new Set(),
    };
    if (
      store.database !== config.resources.consoleD1.id ||
      store.namespace !== config.tenant.namespace
    ) {
      throw new Error('backend lane ' + lane.id + ' differs from the account store of its Console');
    }
    store.orgIds.add(config.tenant.orgId);
    store.projectIds.add(config.tenant.projectId);
    accounts.set(lane.console.laneId, store);
  }
  const accountStores = [...accounts.values()];
  assertUnique(
    [...accountStores.map((store) => store.database), ...provisioned.flatMap(regionalDatabaseIds)],
    'backend D1 identities',
  );
  assertUnique(
    accountStores.map((store) => store.namespace),
    'account namespaces',
  );
  assertUnique(
    accountStores.flatMap((store) => [...store.orgIds]),
    'tenant organizations',
  );
  assertUnique(
    accountStores.flatMap((store) => [...store.projectIds]),
    'tenant projects',
  );
  assertUnique(
    provisioned.map((lane) => lane.provisioning.gatewayDeploymentConfig.tenant.environmentId),
    'tenant environments',
  );
  assertUnique(
    provisioned.map((lane) => lane.provisioning.gatewayDeploymentConfig.session.issuer),
    'session issuers',
  );
  assertUnique(
    provisioned.map(
      (lane) => lane.provisioning.gatewayDeploymentConfig.signingSessionSeal.currentKeyVersion,
    ),
    'signing session seal identities',
  );
  assertUnique(
    provisioned.map((lane) => lane.provisioning.gatewayDeploymentConfig.routerAb.ceremonyJwtKeyId),
    'Router ceremony identities',
  );
  assertUnique(
    provisioned.map(
      (lane) =>
        lane.provisioning.gatewayDeploymentConfig.routerAb.registrationTopology.signerSet
          .signer_set_id,
    ),
    'Router signer-set identities',
  );
}

function assertUnique(values, pathName) {
  if (new Set(values).size !== values.length) {
    throw new Error(pathName + ' must be unique across deployment lanes');
  }
}

function parseNetworkNames(value, pathName) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(pathName + ' must be a non-empty array');
  }
  return value.map((item, index) => {
    const network = requireString(item, pathName + '[' + index + ']');
    if (!['testnet', 'mainnet'].includes(network)) {
      throw new Error(pathName + ' must contain only testnet or mainnet');
    }
    return network;
  });
}

function requireExactArrayValues(actual, expected, pathName) {
  if (
    actual.length !== expected.length ||
    actual.some((value, index) => value !== expected[index])
  ) {
    throw new Error(pathName + ' must contain exactly: ' + expected.join(', '));
  }
}

function requireExactKeys(value, keys, pathName) {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new Error(pathName + ' must contain exactly: ' + keys.join(', '));
  }
}

function requireObject(value, pathName) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(pathName + ' must be an object');
  }
  return value;
}

function requireString(value, pathName) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(pathName + ' must be a non-empty string');
  }
  return value.trim();
}

function requirePattern(value, pattern, pathName) {
  const string = requireString(value, pathName);
  if (!pattern.test(string)) throw new Error(pathName + ' has an invalid value');
  return string;
}

function requireHttpsOrigin(value, pathName) {
  const string = requireString(value, pathName);
  let url;
  try {
    url = new URL(string);
  } catch {
    throw new Error(pathName + ' must be an HTTPS origin');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new Error(pathName + ' must be an HTTPS origin');
  }
  return url.origin;
}

function requireResourceName(value, pathName) {
  return requirePattern(value, /^[a-z0-9][a-z0-9-]{0,62}$/u, pathName);
}

function requireRelativePath(value, pathName) {
  const string = requireString(value, pathName);
  if (path.isAbsolute(string) || string.includes('..')) {
    throw new Error(pathName + ' must be a repository-relative path');
  }
  return string;
}

function requireEnvironmentName(value, pathName) {
  return requirePattern(value, /^[A-Z][A-Z0-9_]*$/u, pathName);
}

function requireSecretName(value, pathName) {
  return requirePattern(value, /^[A-Z][A-Z0-9_]*$/u, pathName);
}

function unique(values, pathName) {
  const result = [];
  const seen = new Set();
  for (const value of values) {
    if (seen.has(value)) throw new Error(pathName + ' must not contain duplicate values');
    seen.add(value);
    result.push(value);
  }
  return result;
}

function formatError(error) {
  return error instanceof Error ? error.message : String(error);
}

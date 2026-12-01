import { createHash } from 'node:crypto';

const RESOURCE_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const D1_DATABASE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TENANT_ID_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,126}[A-Za-z0-9])?$/;
const X25519_PUBLIC_KEY_PATTERN = /^x25519:[0-9a-f]{64}$/;
const ED25519_PUBLIC_KEY_PATTERN = /^ed25519:[1-9A-HJ-NP-Za-km-z]+$/;
const UNSIGNED_INTEGER_PATTERN = /^(?:0|[1-9][0-9]*)$/;
const OUTLAYER_PROJECT_PATTERN = /^[a-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const OUTLAYER_VERSION_KEY_PATTERN = /^[0-9a-f]{64}$/;
const TOKEN_KEY_FIELDS = Object.freeze({ kty: 'EC', crv: 'P-256', alg: 'ES256', use: 'sig' });
const TOKEN_KEY_PART_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const GATEWAY_DEPLOYMENT_CONFIG_SCHEMA_VERSION = 6;
export const DEFAULT_NEAR_INITIAL_BALANCE_YOCTO = '10000000000000000000000';
export const DEFAULT_RELAY_SESSION_AUDIENCE = 'seams-wallet-session';
export const DEFAULT_SESSION_COOKIE_NAME = 'seams-jwt';
export const DEFAULT_CONSOLE_SESSION_AUDIENCE = 'seams-console-session';
export const DEFAULT_CONSOLE_SESSION_COOKIE_NAME = 'seams-console-jwt';
export const DEFAULT_EMAIL_OTP_CHALLENGE_RATE_LIMIT_MAX = '30';
export const DEFAULT_EMAIL_OTP_VERIFY_RATE_LIMIT_MAX = '30';
export const DEFAULT_EMAIL_OTP_GRANT_RATE_LIMIT_MAX = '30';
export const DEFAULT_EMAIL_OTP_RATE_LIMIT_WINDOW_MS = '60000';
export const DEFAULT_EMAIL_OTP_MAX_ATTEMPTS = '5';
export const DEFAULT_EMAIL_OTP_LOCKOUT_TTL_MS = '300000';
export const DEFAULT_EMAIL_OTP_SENSITIVE_ATTEMPT_RATE_LIMIT_MAX = '5';
export const GATEWAY_WORKER_COMPATIBILITY_DATE = '2026-07-18';
export const GATEWAY_WORKER_COMPATIBILITY_FLAGS = Object.freeze(['nodejs_compat']);

export const GATEWAY_RUNTIME_PROFILE_KINDS = {
  testnetLiveDemo: 'testnet_live_demo',
  testnetService: 'testnet_service',
  mainnetService: 'mainnet_service',
};
const BACKEND_LANE_DEFINITIONS = Object.freeze({
  'staging-testnet': Object.freeze({
    runtimeProfileKind: 'testnet_live_demo',
    serviceNames: Object.freeze({
      deriverA: 'router-ab-deriver-a-staging',
      deriverB: 'router-ab-deriver-b-staging',
      signingWorker: 'router-ab-signing-worker-staging',
      mpcRouter: 'router-ab-mpc-router-staging',
    }),
  }),
  'production-testnet': Object.freeze({
    runtimeProfileKind: 'testnet_live_demo',
    serviceNames: Object.freeze({
      deriverA: 'router-ab-deriver-a-testnet',
      deriverB: 'router-ab-deriver-b-testnet',
      signingWorker: 'router-ab-signing-worker-testnet',
      mpcRouter: 'router-ab-mpc-router-testnet',
    }),
  }),
  'production-mainnet': Object.freeze({
    runtimeProfileKind: 'mainnet_service',
    serviceNames: Object.freeze({
      deriverA: 'router-ab-deriver-a',
      deriverB: 'router-ab-deriver-b',
      signingWorker: 'router-ab-signing-worker',
      mpcRouter: 'router-ab-mpc-router',
    }),
  }),
});
export const GATEWAY_EMAIL_OTP_DELIVERY_KINDS = {
  emailProvider: 'email_provider',
  demoCodeResponse: 'demo_code_response',
  providerAndDemoCode: 'provider_and_demo_code',
};
export function buildGatewayRuntimeProfile(kind, emailOtpDeliveryKind) {
  switch (kind) {
    case GATEWAY_RUNTIME_PROFILE_KINDS.testnetLiveDemo: {
      const deliveryKind =
        emailOtpDeliveryKind || GATEWAY_EMAIL_OTP_DELIVERY_KINDS.demoCodeResponse;
      if (
        deliveryKind !== GATEWAY_EMAIL_OTP_DELIVERY_KINDS.demoCodeResponse &&
        deliveryKind !== GATEWAY_EMAIL_OTP_DELIVERY_KINDS.providerAndDemoCode
      ) {
        throw new Error(
          'testnet_live_demo requires demo_code_response or provider_and_demo_code Email OTP delivery',
        );
      }
      return {
        kind,
        nearFunding: {
          kind: 'implicit_account_relayer',
          network: 'near_testnet',
        },
        emailOtpDelivery: {
          kind: deliveryKind,
        },
      };
    }
    case GATEWAY_RUNTIME_PROFILE_KINDS.testnetService:
      if (
        emailOtpDeliveryKind &&
        emailOtpDeliveryKind !== GATEWAY_EMAIL_OTP_DELIVERY_KINDS.emailProvider
      ) {
        throw new Error(`${kind} requires email_provider Email OTP delivery`);
      }
      return {
        kind,
        nearFunding: {
          kind: 'implicit_account_relayer',
          network: 'near_testnet',
        },
        emailOtpDelivery: { kind: 'email_provider' },
      };
    case GATEWAY_RUNTIME_PROFILE_KINDS.mainnetService:
      if (
        emailOtpDeliveryKind &&
        emailOtpDeliveryKind !== GATEWAY_EMAIL_OTP_DELIVERY_KINDS.emailProvider
      ) {
        throw new Error(`${kind} requires email_provider Email OTP delivery`);
      }
      return {
        kind,
        nearFunding: { kind: 'disabled' },
        emailOtpDelivery: { kind: 'email_provider' },
      };
    default:
      throw new Error(
        `runtime profile must be ${Object.values(GATEWAY_RUNTIME_PROFILE_KINDS).join(', ')}`,
      );
  }
}

export function gatewayRuntimeProfileNearNetwork(runtimeProfile) {
  switch (runtimeProfile.kind) {
    case GATEWAY_RUNTIME_PROFILE_KINDS.testnetLiveDemo:
    case GATEWAY_RUNTIME_PROFILE_KINDS.testnetService:
      return 'testnet';
    case GATEWAY_RUNTIME_PROFILE_KINDS.mainnetService:
      return 'mainnet';
    default:
      throw new Error(`Unsupported Gateway runtime profile: ${String(runtimeProfile.kind)}`);
  }
}

export function parseGatewayDeploymentConfig(source, expectedLaneId) {
  const root = parseJsonObject(source, 'Gateway deployment config');
  requireExactInteger(
    root.schemaVersion,
    GATEWAY_DEPLOYMENT_CONFIG_SCHEMA_VERSION,
    'schemaVersion',
  );
  requireExactKeys(root, gatewayDeploymentConfigKeys(), 'Gateway deployment config');
  const expectedLane = requireBackendLaneId(expectedLaneId, 'expected lane');
  const lane = requireBackendLaneId(root.lane, 'lane');
  if (lane !== expectedLane) {
    throw new Error(`lane must match --lane ${expectedLane}`);
  }

  const laneDefinition = BACKEND_LANE_DEFINITIONS[lane];
  const serviceNames = laneDefinition.serviceNames;
  const runtimeProfile = parseRuntimeProfile(root.runtimeProfile);
  requireExactString(
    runtimeProfile.kind,
    laneDefinition.runtimeProfileKind,
    `runtimeProfile.kind for ${lane}`,
  );
  const resources = parseGatewayDeploymentResources(root.resources);
  const tenant = parseTenant(root.tenant);
  const origins = parseOrigins(root.origins);
  const session = parseSession(root.session);
  const signingSessionSeal = parseSigningSessionSeal(root.signingSessionSeal);
  const emailOtpServerSeal = parseEmailOtpServerSeal(
    root.emailOtpServerSeal,
    signingSessionSeal.currentKeyVersion,
  );
  const routerAb = parseRouterAb(root.routerAb, serviceNames);
  const optional = parseOptionalConfig(root.optional);

  if (lane === 'production-mainnet' && optional.nearRelayer) {
    throw new Error('production-mainnet must not configure optional.nearRelayer');
  }
  requireNearFundingConfiguration(runtimeProfile, optional.nearRelayer);
  return {
    schemaVersion: GATEWAY_DEPLOYMENT_CONFIG_SCHEMA_VERSION,
    lane,
    runtimeProfile,
    resources,
    tenant,
    origins,
    session,
    signingSessionSeal,
    emailOtpServerSeal,
    routerAb,
    optional,
    serviceNames,
  };
}

function gatewayDeploymentConfigKeys() {
  return [
    'schemaVersion',
    'lane',
    'runtimeProfile',
    'resources',
    'tenant',
    'origins',
    'session',
    'signingSessionSeal',
    'emailOtpServerSeal',
    'routerAb',
    'optional',
  ];
}

function parseRuntimeProfile(value) {
  const runtimeProfile = requireObject(value, 'runtimeProfile');
  requireExactKeys(runtimeProfile, ['kind', 'nearFunding', 'emailOtpDelivery'], 'runtimeProfile');
  const kind = requireString(runtimeProfile.kind, 'runtimeProfile.kind');
  const emailOtpDelivery = requireObject(
    runtimeProfile.emailOtpDelivery,
    'runtimeProfile.emailOtpDelivery',
  );
  requireExactKeys(emailOtpDelivery, ['kind'], 'runtimeProfile.emailOtpDelivery');
  const canonical = buildGatewayRuntimeProfile(
    kind,
    requireString(emailOtpDelivery.kind, 'runtimeProfile.emailOtpDelivery.kind'),
  );
  const nearFunding = requireObject(runtimeProfile.nearFunding, 'runtimeProfile.nearFunding');
  if (canonical.nearFunding.kind === 'implicit_account_relayer') {
    requireExactKeys(nearFunding, ['kind', 'network'], 'runtimeProfile.nearFunding');
    requireExactString(
      nearFunding.kind,
      canonical.nearFunding.kind,
      'runtimeProfile.nearFunding.kind',
    );
    requireExactString(
      nearFunding.network,
      canonical.nearFunding.network,
      'runtimeProfile.nearFunding.network',
    );
    return canonical;
  }
  requireExactKeys(nearFunding, ['kind'], 'runtimeProfile.nearFunding');
  requireExactString(
    nearFunding.kind,
    canonical.nearFunding.kind,
    'runtimeProfile.nearFunding.kind',
  );
  return canonical;
}

function requireNearFundingConfiguration(runtimeProfile, nearRelayer) {
  if (runtimeProfile.nearFunding.kind === 'implicit_account_relayer' && !nearRelayer) {
    throw new Error('testnet_live_demo requires optional.nearRelayer');
  }
  if (!nearRelayer) return;

  const expectedNetwork = gatewayRuntimeProfileNearNetwork(runtimeProfile);
  const configuredNetwork = knownNearNetworkForRpcUrl(nearRelayer.rpcUrl);
  if (configuredNetwork && configuredNetwork !== expectedNetwork) {
    throw new Error(
      `optional.nearRelayer.rpcUrl targets NEAR ${configuredNetwork}, ` +
        `but runtimeProfile targets NEAR ${expectedNetwork}`,
    );
  }
  if (
    runtimeProfile.nearFunding.kind === 'implicit_account_relayer' &&
    nearRelayer.initialBalanceYocto === '0'
  ) {
    throw new Error(
      'testnet_live_demo requires a positive optional.nearRelayer.initialBalanceYocto',
    );
  }
}

function knownNearNetworkForRpcUrl(rpcUrl) {
  const hostname = new URL(rpcUrl).hostname.toLowerCase();
  if (hostname === 'rpc.testnet.fastnear.com') return 'testnet';
  if (hostname === 'rpc.mainnet.near.org') return 'mainnet';
  return null;
}

export const WALLET_REGIONS = Object.freeze(['US', 'WEUR', 'APAC', 'OC']);

export function parseGatewayDeploymentResources(value) {
  const resources = requireObject(value, 'resources');
  const hasAuthWorker = Object.hasOwn(resources, 'authWorker');
  requireExactKeys(
    resources,
    [
      'workerName',
      'ingressRegion',
      'consoleD1',
      'regions',
      ...(hasAuthWorker ? ['authWorker'] : []),
    ],
    'resources',
  );
  const rawRegions = requireObject(resources.regions, 'resources.regions');
  requireExactKeys(rawRegions, WALLET_REGIONS, 'resources.regions');
  const regions = {};
  const names = new Set();
  const consoleD1 = parseGatewayD1Resource(resources.consoleD1, 'resources.consoleD1');
  const ids = new Set([consoleD1.id]);
  names.add(consoleD1.name);
  for (const region of WALLET_REGIONS) {
    const label = `resources.regions.${region}`;
    const raw = requireObject(rawRegions[region], label);
    requireExactKeys(raw, ['workerName', 'placementRegion', 'signerD1'], label);
    const signerD1 = parseD1Allocation(raw.signerD1, `${label}.signerD1`);
    const { name } = signerD1;
    const workerName = requirePattern(raw.workerName, RESOURCE_NAME_PATTERN, `${label}.workerName`);
    if (!workerName.includes('gateway'))
      throw new Error(`${label}.workerName must contain gateway`);
    if (names.has(name) || names.has(workerName))
      throw new Error('Regional resource names must be distinct');
    names.add(name);
    names.add(workerName);
    if (signerD1.kind === 'allocated') {
      if (ids.has(signerD1.id))
        throw new Error('Console, OTP counter, and regional signer D1 identities must be distinct');
      ids.add(signerD1.id);
    }
    regions[region] = {
      workerName,
      placementRegion: requireString(raw.placementRegion, `${label}.placementRegion`),
      signerD1,
    };
  }
  const ingressRegion = requireString(resources.ingressRegion, 'resources.ingressRegion');
  if (!WALLET_REGIONS.includes(ingressRegion)) throw new Error('Unknown ingress region');
  const workerName = requirePattern(
    resources.workerName,
    RESOURCE_NAME_PATTERN,
    'resources.workerName',
  );
  if (regions[ingressRegion].workerName !== workerName)
    throw new Error('Ingress worker must match its regional Gateway');
  if (!hasAuthWorker) return { workerName, ingressRegion, consoleD1, regions };
  const authWorker = parseAuthWorkerResource(resources.authWorker, 'resources.authWorker');
  if (names.has(authWorker.workerName) || names.has(authWorker.d1.name))
    throw new Error('Auth Worker resource names must be distinct');
  if (authWorker.d1.kind === 'allocated' && ids.has(authWorker.d1.id))
    throw new Error('The Auth Worker D1 identity must be distinct');
  return { workerName, ingressRegion, consoleD1, regions, authWorker };
}

/* The Auth Worker of a lane (Refactor 251): one Worker and one D1 database, at its own origin,
   which is the issuer of its tokens. Its database stays pending until the owner creates it. */
function parseAuthWorkerResource(value, label) {
  const resource = requireObject(value, label);
  requireExactKeys(resource, ['workerName', 'origin', 'd1', 'accounts'], label);
  const origin = requireHttpsUrl(resource.origin, `${label}.origin`);
  if (new URL(origin).origin !== origin) throw new Error(`${label}.origin must be an origin`);
  return {
    workerName: requirePattern(resource.workerName, RESOURCE_NAME_PATTERN, `${label}.workerName`),
    origin,
    d1: parseD1Allocation(resource.d1, `${label}.d1`),
    accounts: parseAccounts(resource.accounts, `${label}.accounts`),
  };
}

/* The accounts of the lane. `on` is one switch for three things: the Gateways trust the keys of the
   Auth Worker, the Wallet origin serves the account frame, and the Wallet document names the
   Gateway. They must change together. With the frame alone, the wallet reports a removed method to
   an Auth Worker that cannot ask the Gateway about it, and the report is lost.

   Do not turn them on with @seams/host 0.80.0 while the old email sign-in exists. A wallet that it
   makes has no account, so the Auth Worker refuses its email code, and the Gateway sends none. */
function parseAccounts(value, label) {
  const accounts = requireObject(value, label);
  if (accounts.kind === 'off') {
    requireExactKeys(accounts, ['kind'], label);
    return { kind: 'off' };
  }
  if (accounts.kind !== 'on') throw new Error(`${label}.kind must be off or on`);
  requireExactKeys(accounts, ['kind', 'trustedKeys'], label);
  if (!Array.isArray(accounts.trustedKeys) || accounts.trustedKeys.length === 0)
    throw new Error(`${label}.trustedKeys must name a public key`);
  const trustedKeys = accounts.trustedKeys.map((key, index) =>
    parseTokenKey(key, `${label}.trustedKeys[${index}]`),
  );
  if (new Set(trustedKeys.map((key) => key.kid)).size !== trustedKeys.length)
    throw new Error(`${label}.trustedKeys must name each key once`);
  return { kind: 'on', trustedKeys };
}

/* The Auth Worker of a lane whose accounts are on, or null. */
export function accountsAuthWorker(deployment) {
  const { authWorker } = deployment.resources;
  if (authWorker?.accounts.kind !== 'on') return null;
  // The Wallet document names one Gateway and refuses each other host, also a former one.
  if (deployment.origins.formerGateways?.length)
    throw new Error(`${deployment.lane}: accounts need a lane with no former Gateway host`);
  return requireAllocatedAuthWorker(deployment);
}

/* A public key of the Auth Worker's key set. The exact fields keep a private part out, and the ID
   is the RFC 7638 thumbprint of the key, as the Auth Worker makes it. To rotate the key, trust both
   keys and deploy, change the secret and deploy, then remove the old key and deploy. */
function parseTokenKey(value, label) {
  const key = requireObject(value, label);
  requireExactKeys(key, ['kty', 'crv', 'x', 'y', 'kid', 'alg', 'use'], label);
  for (const [name, expected] of Object.entries(TOKEN_KEY_FIELDS)) {
    if (key[name] !== expected) throw new Error(`${label}.${name} must be ${expected}`);
  }
  const x = requirePattern(key.x, TOKEN_KEY_PART_PATTERN, `${label}.x`);
  const y = requirePattern(key.y, TOKEN_KEY_PART_PATTERN, `${label}.y`);
  const kid = tokenKeyThumbprint({ x, y });
  if (key.kid !== kid) throw new Error(`${label}.kid must be the thumbprint of the key`);
  return { ...TOKEN_KEY_FIELDS, x, y, kid };
}

/* The ID of a P-256 public key: its RFC 7638 thumbprint. */
export function tokenKeyThumbprint({ x, y }) {
  return createHash('sha256')
    .update(JSON.stringify({ crv: TOKEN_KEY_FIELDS.crv, kty: TOKEN_KEY_FIELDS.kty, x, y }))
    .digest('base64url');
}

/* True when the lane trusts this public key of its Auth Worker. */
export function isTrustedTokenKey(accounts, key) {
  return accounts.trustedKeys.some((trusted) =>
    Object.entries(trusted).every(([name, value]) => key[name] === value),
  );
}

/* The lane's Auth Worker, once its database exists. */
export function requireAllocatedAuthWorker(deployment) {
  const authWorker = deployment.resources.authWorker;
  if (!authWorker) throw new Error(`${deployment.lane} has no Auth Worker`);
  if (authWorker.d1.kind !== 'allocated') {
    throw new Error(`${deployment.lane}: the Auth Worker D1 allocation is pending`);
  }
  return authWorker;
}

export function requireAllocatedWalletRegions(deployment) {
  for (const region of WALLET_REGIONS) {
    if (deployment.resources.regions[region].signerD1.kind !== 'allocated') {
      throw new Error(`${deployment.lane}: ${region} signer D1 allocation is pending`);
    }
  }
  return deployment.resources.regions;
}

function parseD1Allocation(value, label) {
  const allocation = requireObject(value, label);
  const kind = allocation.kind;
  if (kind !== 'allocated' && kind !== 'pending')
    throw new Error(`${label}.kind must be allocated or pending`);
  requireExactKeys(
    allocation,
    kind === 'allocated' ? ['kind', 'name', 'id'] : ['kind', 'name'],
    label,
  );
  const name = requirePattern(allocation.name, RESOURCE_NAME_PATTERN, `${label}.name`);
  if (kind === 'pending') return { kind, name };
  return {
    kind,
    name,
    id: requireNonZeroHexPattern(allocation.id, D1_DATABASE_ID_PATTERN, `${label}.id`),
  };
}

export function parseGatewayD1Resource(value, path) {
  const resource = requireObject(value, path);
  requireExactKeys(resource, ['name', 'id'], path);
  return {
    name: requirePattern(resource.name, RESOURCE_NAME_PATTERN, `${path}.name`),
    id: requireNonZeroHexPattern(resource.id, D1_DATABASE_ID_PATTERN, `${path}.id`),
  };
}

function parseTenant(value) {
  const tenant = requireObject(value, 'tenant');
  requireExactKeys(tenant, ['namespace', 'orgId', 'projectId', 'environmentId'], 'tenant');
  return {
    namespace: requireTenantId(tenant.namespace, 'tenant.namespace'),
    orgId: requireTenantId(tenant.orgId, 'tenant.orgId'),
    projectId: requireTenantId(tenant.projectId, 'tenant.projectId'),
    environmentId: requireTenantId(tenant.environmentId, 'tenant.environmentId'),
  };
}

function parseOrigins(value) {
  const origins = requireObject(value, 'origins');
  const former = Object.hasOwn(origins, 'formerGateways');
  requireExactKeys(
    origins,
    ['gateway', 'allowedCors', ...(former ? ['formerGateways'] : [])],
    'origins',
  );
  const gateway = requireHttpsUrl(origins.gateway, 'origins.gateway');
  return {
    gateway,
    // A former Gateway host stays a custom domain of the Gateway, so callers that
    // still name it keep working. An API host never redirects.
    ...(former ? { formerGateways: parseFormerGateways(origins.formerGateways, gateway) } : {}),
    allowedCors: parseBrowserOrigins(origins.allowedCors, 'origins.allowedCors'),
  };
}

function parseFormerGateways(value, gateway) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error('origins.formerGateways must be a non-empty array when present');
  }
  const origins = value.map((origin, index) =>
    requireHttpsUrl(origin, `origins.formerGateways[${index}]`),
  );
  if (new Set(origins).size !== origins.length || origins.includes(gateway)) {
    throw new Error('origins.formerGateways must be unique and must not repeat origins.gateway');
  }
  return Object.freeze(origins);
}

function parseSession(value) {
  const session = requireObject(value, 'session');
  requireExactKeys(session, ['issuer'], 'session');
  return {
    issuer: requireString(session.issuer, 'session.issuer'),
  };
}

function parseSigningSessionSeal(value) {
  const seal = requireObject(value, 'signingSessionSeal');
  requireExactKeys(
    seal,
    ['algorithm', 'currentKeyVersion', 'acceptedWarmKeyVersions'],
    'signingSessionSeal',
  );
  requireExactString(
    seal.algorithm,
    'ristretto255-sha512-poprf-v1',
    'signingSessionSeal.algorithm',
  );
  const currentKeyVersion = requireString(
    seal.currentKeyVersion,
    'signingSessionSeal.currentKeyVersion',
  );
  const acceptedWarmKeyVersions = parseStringArray(
    seal.acceptedWarmKeyVersions,
    'signingSessionSeal.acceptedWarmKeyVersions',
  );
  if (!acceptedWarmKeyVersions.includes(currentKeyVersion)) {
    throw new Error('signingSessionSeal.acceptedWarmKeyVersions must include currentKeyVersion');
  }
  return {
    algorithm: 'ristretto255-sha512-poprf-v1',
    currentKeyVersion,
    acceptedWarmKeyVersions,
  };
}

function parseEmailOtpServerSeal(value, currentKeyVersion) {
  const seal = requireObject(value, 'emailOtpServerSeal');
  requireExactKeys(seal, ['acceptedWarmKeyVersions'], 'emailOtpServerSeal');
  const acceptedWarmKeyVersions = parseStringArray(
    seal.acceptedWarmKeyVersions,
    'emailOtpServerSeal.acceptedWarmKeyVersions',
  );
  if (!acceptedWarmKeyVersions.includes(currentKeyVersion)) {
    throw new Error('emailOtpServerSeal.acceptedWarmKeyVersions must include currentKeyVersion');
  }
  return { acceptedWarmKeyVersions };
}

function parseRouterAb(value, serviceNames) {
  const routerAb = requireObject(value, 'routerAb');
  requireExactKeys(
    routerAb,
    [
      'ceremonyJwtAudience',
      'ceremonyJwtKeyId',
      'publicKeyset',
      'registrationTopology',
      'deriverAYaoInputPublicKey',
      'deriverBYaoInputPublicKey',
      'signingWorkerOutputPublicKey',
    ],
    'routerAb',
  );
  const publicKeyset = parsePublicKeyset(routerAb.publicKeyset);
  const registrationTopology = parseRegistrationTopology(
    routerAb.registrationTopology,
    serviceNames,
  );
  requireRegistrationKeysMatch(publicKeyset, registrationTopology);
  const deriverAInputPublicKey = publicKeyset.signer_envelope_hpke.current.deriver_a.public_key;
  const deriverBInputPublicKey = publicKeyset.signer_envelope_hpke.current.deriver_b.public_key;
  const signingWorkerOutputPublicKey = publicKeyset.signing_worker_server_output_hpke.public_key;
  requireEqual(
    requireNonZeroHexPattern(
      routerAb.deriverAYaoInputPublicKey,
      X25519_PUBLIC_KEY_PATTERN,
      'routerAb.deriverAYaoInputPublicKey',
    ),
    deriverAInputPublicKey,
    'routerAb.deriverAYaoInputPublicKey and publicKeyset',
  );
  requireEqual(
    requireNonZeroHexPattern(
      routerAb.deriverBYaoInputPublicKey,
      X25519_PUBLIC_KEY_PATTERN,
      'routerAb.deriverBYaoInputPublicKey',
    ),
    deriverBInputPublicKey,
    'routerAb.deriverBYaoInputPublicKey and publicKeyset',
  );
  requireEqual(
    requireNonZeroHexPattern(
      routerAb.signingWorkerOutputPublicKey,
      X25519_PUBLIC_KEY_PATTERN,
      'routerAb.signingWorkerOutputPublicKey',
    ),
    signingWorkerOutputPublicKey,
    'routerAb.signingWorkerOutputPublicKey and publicKeyset',
  );
  return {
    ceremonyJwtAudience: requireString(
      routerAb.ceremonyJwtAudience,
      'routerAb.ceremonyJwtAudience',
    ),
    ceremonyJwtKeyId: requireString(routerAb.ceremonyJwtKeyId, 'routerAb.ceremonyJwtKeyId'),
    publicKeyset,
    registrationTopology,
    deriverAInputPublicKey,
    deriverBInputPublicKey,
    signingWorkerOutputPublicKey,
  };
}

function parsePublicKeyset(value) {
  const keyset = requireObject(value, 'routerAb.publicKeyset');
  requireExactKeys(
    keyset,
    ['keyset_version', 'signer_envelope_hpke', 'signing_worker_server_output_hpke'],
    'routerAb.publicKeyset',
  );
  if (keyset.keyset_version !== 'router_ab_keyset_v2') {
    throw new Error('routerAb.publicKeyset.keyset_version must be router_ab_keyset_v2');
  }
  const signerEnvelope = requireObject(
    keyset.signer_envelope_hpke,
    'routerAb.publicKeyset.signer_envelope_hpke',
  );
  requireExactKeys(signerEnvelope, ['current'], 'routerAb.publicKeyset.signer_envelope_hpke');
  const current = requireObject(
    signerEnvelope.current,
    'routerAb.publicKeyset.signer_envelope_hpke.current',
  );
  requireExactKeys(
    current,
    ['deriver_a', 'deriver_b'],
    'routerAb.publicKeyset.signer_envelope_hpke.current',
  );
  const workerOutput = requireObject(
    keyset.signing_worker_server_output_hpke,
    'routerAb.publicKeyset.signing_worker_server_output_hpke',
  );
  requireExactKeys(
    workerOutput,
    ['key_epoch', 'public_key'],
    'routerAb.publicKeyset.signing_worker_server_output_hpke',
  );
  return {
    keyset_version: 'router_ab_keyset_v2',
    signer_envelope_hpke: {
      current: {
        deriver_a: parseEnvelopeKey(
          current.deriver_a,
          'signer_a',
          'routerAb.publicKeyset.signer_envelope_hpke.current.deriver_a',
        ),
        deriver_b: parseEnvelopeKey(
          current.deriver_b,
          'signer_b',
          'routerAb.publicKeyset.signer_envelope_hpke.current.deriver_b',
        ),
      },
    },
    signing_worker_server_output_hpke: {
      key_epoch: requireEpoch(
        workerOutput.key_epoch,
        'routerAb.publicKeyset.signing_worker_server_output_hpke.key_epoch',
      ),
      public_key: requireNonZeroHexPattern(
        workerOutput.public_key,
        X25519_PUBLIC_KEY_PATTERN,
        'routerAb.publicKeyset.signing_worker_server_output_hpke.public_key',
      ),
    },
  };
}

function parseEnvelopeKey(value, expectedRole, path) {
  const key = requireObject(value, path);
  requireExactKeys(key, ['role', 'key_epoch', 'public_key'], path);
  requireExactString(key.role, expectedRole, `${path}.role`);
  return {
    role: expectedRole,
    key_epoch: requireEpoch(key.key_epoch, `${path}.key_epoch`),
    public_key: requireNonZeroHexPattern(
      key.public_key,
      X25519_PUBLIC_KEY_PATTERN,
      `${path}.public_key`,
    ),
  };
}

function parseRegistrationTopology(value, serviceNames) {
  const topology = requireObject(value, 'routerAb.registrationTopology');
  requireExactKeys(
    topology,
    ['routerId', 'signerSet', 'deriverRecipientKeys'],
    'routerAb.registrationTopology',
  );
  requireExactString(
    topology.routerId,
    serviceNames.mpcRouter,
    'routerAb.registrationTopology.routerId',
  );
  const signerSet = requireObject(topology.signerSet, 'routerAb.registrationTopology.signerSet');
  requireExactKeys(
    signerSet,
    ['signer_set_id', 'policy', 'signer_a', 'signer_b', 'selected_server'],
    'routerAb.registrationTopology.signerSet',
  );
  requireExactString(signerSet.policy, 'all_2', 'routerAb.registrationTopology.signerSet.policy');
  const selectedServer = requireObject(
    signerSet.selected_server,
    'routerAb.registrationTopology.signerSet.selected_server',
  );
  requireExactKeys(
    selectedServer,
    ['server_id', 'key_epoch', 'recipient_encryption_key'],
    'routerAb.registrationTopology.signerSet.selected_server',
  );
  requireExactString(
    selectedServer.server_id,
    serviceNames.signingWorker,
    'routerAb.registrationTopology.signerSet.selected_server.server_id',
  );
  const recipientKeys = requireObject(
    topology.deriverRecipientKeys,
    'routerAb.registrationTopology.deriverRecipientKeys',
  );
  requireExactKeys(
    recipientKeys,
    ['deriver_a', 'deriver_b'],
    'routerAb.registrationTopology.deriverRecipientKeys',
  );
  return {
    routerId: serviceNames.mpcRouter,
    signerSet: {
      signer_set_id: requireString(
        signerSet.signer_set_id,
        'routerAb.registrationTopology.signerSet.signer_set_id',
      ),
      policy: 'all_2',
      signer_a: parseSignerIdentity(
        signerSet.signer_a,
        'signer_a',
        'signer-a',
        'routerAb.registrationTopology.signerSet.signer_a',
      ),
      signer_b: parseSignerIdentity(
        signerSet.signer_b,
        'signer_b',
        'signer-b',
        'routerAb.registrationTopology.signerSet.signer_b',
      ),
      selected_server: {
        server_id: serviceNames.signingWorker,
        key_epoch: requireEpoch(
          selectedServer.key_epoch,
          'routerAb.registrationTopology.signerSet.selected_server.key_epoch',
        ),
        recipient_encryption_key: requireNonZeroHexPattern(
          selectedServer.recipient_encryption_key,
          X25519_PUBLIC_KEY_PATTERN,
          'routerAb.registrationTopology.signerSet.selected_server.recipient_encryption_key',
        ),
      },
    },
    deriverRecipientKeys: {
      deriver_a: parseEnvelopeKey(
        recipientKeys.deriver_a,
        'signer_a',
        'routerAb.registrationTopology.deriverRecipientKeys.deriver_a',
      ),
      deriver_b: parseEnvelopeKey(
        recipientKeys.deriver_b,
        'signer_b',
        'routerAb.registrationTopology.deriverRecipientKeys.deriver_b',
      ),
    },
  };
}

function parseSignerIdentity(value, expectedRole, expectedId, path) {
  const signer = requireObject(value, path);
  requireExactKeys(signer, ['role', 'signer_id', 'key_epoch'], path);
  requireExactString(signer.role, expectedRole, `${path}.role`);
  requireExactString(signer.signer_id, expectedId, `${path}.signer_id`);
  return {
    role: expectedRole,
    signer_id: expectedId,
    key_epoch: requireEpoch(signer.key_epoch, `${path}.key_epoch`),
  };
}

function parseOptionalConfig(value) {
  const optional = requireObject(value, 'optional');
  requireAllowedAndRequiredKeys(
    optional,
    ['nearRelayer', 'googleOidcClientId', 'speakToSignVerifier'],
    ['nearRelayer', 'googleOidcClientId'],
    'optional',
  );
  return {
    nearRelayer: parseNearRelayer(optional.nearRelayer),
    googleOidcClientId: parseNullableString(
      optional.googleOidcClientId,
      'optional.googleOidcClientId',
    ),
    speakToSignVerifier: parseSpeakToSignVerifier(optional.speakToSignVerifier),
  };
}

/**
 * The verifier behind `POST /speak-to-sign/v1/verify`. `backend` names the one backend of the
 * lane, which the Gateway reads as SPEAK_TO_SIGN_BACKEND (@seams/host 0.77.0 and later).
 */
function parseSpeakToSignVerifier(value) {
  if (value === undefined || value === null) return null;
  const path = 'optional.speakToSignVerifier';
  const verifier = requireObject(value, path);
  switch (verifier.backend) {
    case 'sayso':
      return parseSaySoVerifier(verifier, path);
    case 'outlayer':
      return parseOutLayerVerifier(verifier, path);
    default:
      throw new Error(`${path}.backend must be sayso or outlayer`);
  }
}

/**
 * SaySo, the Seams operator's Cloudflare verifier. The Gateway calls the lane's SaySo Worker
 * through the service binding SAYSO with the secret SAYSO_API_KEY; that Worker has no public
 * route.
 */
function parseSaySoVerifier(verifier, path) {
  requireAllowedAndRequiredKeys(
    verifier,
    ['backend', 'saysoWorkerName'],
    ['backend', 'saysoWorkerName'],
    path,
  );
  return {
    backend: 'sayso',
    saysoWorkerName: requirePattern(
      verifier.saysoWorkerName,
      RESOURCE_NAME_PATTERN,
      `${path}.saysoWorkerName`,
    ),
  };
}

/**
 * The public settings of the OutLayer verifier. Its payment key is the secret
 * SPEAK_TO_SIGN_OUTLAYER_PAYMENT_KEY; the route needs all six values. `veniceVersionKey` is
 * optional: the WASM hash of the verifier's `venice` build, which the route calls only while
 * NEAR AI Whisper is down.
 */
function parseOutLayerVerifier(verifier, path) {
  const required = [
    'backend',
    'outlayerBaseUrl',
    'project',
    'versionKey',
    'secretsProfile',
    'secretsAccountId',
  ];
  requireAllowedAndRequiredKeys(verifier, [...required, 'veniceVersionKey'], required, path);
  const veniceVersionKey =
    verifier.veniceVersionKey === undefined
      ? null
      : requirePattern(
          verifier.veniceVersionKey,
          OUTLAYER_VERSION_KEY_PATTERN,
          `${path}.veniceVersionKey`,
        );
  if (veniceVersionKey !== null && veniceVersionKey === verifier.versionKey) {
    throw new Error(`${path}.veniceVersionKey must be another WASM hash than versionKey`);
  }
  return {
    backend: 'outlayer',
    veniceVersionKey,
    outlayerBaseUrl: requireHttpsUrl(verifier.outlayerBaseUrl, `${path}.outlayerBaseUrl`),
    project: requirePattern(verifier.project, OUTLAYER_PROJECT_PATTERN, `${path}.project`),
    versionKey: requirePattern(
      verifier.versionKey,
      OUTLAYER_VERSION_KEY_PATTERN,
      `${path}.versionKey`,
    ),
    secretsProfile: requireString(verifier.secretsProfile, `${path}.secretsProfile`),
    secretsAccountId: requireString(verifier.secretsAccountId, `${path}.secretsAccountId`),
  };
}

function parseNearRelayer(value) {
  if (value === null) return null;
  const relayer = requireObject(value, 'optional.nearRelayer');
  requireAllowedAndRequiredKeys(
    relayer,
    ['accountId', 'publicKey', 'rpcUrl', 'initialBalanceYocto'],
    ['accountId', 'rpcUrl'],
    'optional.nearRelayer',
  );
  const initialBalance =
    relayer.initialBalanceYocto === undefined
      ? DEFAULT_NEAR_INITIAL_BALANCE_YOCTO
      : requirePattern(
          relayer.initialBalanceYocto,
          UNSIGNED_INTEGER_PATTERN,
          'optional.nearRelayer.initialBalanceYocto',
        );
  return {
    accountId: requireString(relayer.accountId, 'optional.nearRelayer.accountId'),
    publicKey: parseNullablePattern(
      relayer.publicKey,
      ED25519_PUBLIC_KEY_PATTERN,
      'optional.nearRelayer.publicKey',
    ),
    rpcUrl: requireHttpsUrl(relayer.rpcUrl, 'optional.nearRelayer.rpcUrl'),
    initialBalanceYocto: initialBalance,
  };
}

function parseNullableString(value, path) {
  if (value === null) return null;
  return requireString(value, path);
}

function parseNullablePattern(value, pattern, path) {
  if (value === null || value === undefined) return null;
  return requirePattern(value, pattern, path);
}

function requireRegistrationKeysMatch(keyset, topology) {
  requireEqual(
    keyset.signer_envelope_hpke.current.deriver_a.public_key,
    topology.deriverRecipientKeys.deriver_a.public_key,
    'Deriver A registration public key',
  );
  requireEqual(
    keyset.signer_envelope_hpke.current.deriver_b.public_key,
    topology.deriverRecipientKeys.deriver_b.public_key,
    'Deriver B registration public key',
  );
  requireEqual(
    keyset.signing_worker_server_output_hpke.public_key,
    topology.signerSet.selected_server.recipient_encryption_key,
    'SigningWorker registration public key',
  );
}

export function parseBrowserOrigins(value, path) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${path} must be a non-empty array`);
  }
  const origins = [];
  for (const entry of value) {
    const origin = requireString(entry, path);
    let url;
    try {
      url = new URL(origin);
    } catch {
      throw new Error(`${path} must contain browser origins`);
    }
    const loopback =
      url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (
      (url.protocol !== 'https:' && !loopback) ||
      url.origin !== origin ||
      url.username ||
      url.password
    ) {
      throw new Error(`${path} requires exact HTTPS or loopback HTTP origins`);
    }
    origins.push(origin);
  }
  return Object.freeze([...new Set(origins)]);
}

function parseStringArray(value, path) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${path} must be a non-empty array`);
  }
  const entries = value.map((entry, index) => requireString(entry, `${path}[${index}]`));
  if (new Set(entries).size !== entries.length) {
    throw new Error(`${path} must not contain duplicates`);
  }
  return entries;
}

function parseJsonObject(source, path) {
  let parsed;
  try {
    parsed = JSON.parse(String(source || ''));
  } catch {
    throw new Error(`${path} must contain valid JSON`);
  }
  return requireObject(parsed, path);
}

function requireObject(value, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${path} must be an object`);
  }
  return value;
}

function requireExactKeys(value, keys, path) {
  requireAllowedAndRequiredKeys(value, keys, keys, path);
}

function requireAllowedAndRequiredKeys(value, allowedKeys, requiredKeys, path) {
  const allowed = new Set(allowedKeys);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new Error(`${path}.${key} is not supported`);
  }
  for (const key of requiredKeys) {
    if (!Object.hasOwn(value, key)) throw new Error(`${path}.${key} is required`);
  }
}

function requireString(value, path) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${path} must be a non-empty string`);
  }
  return value.trim();
}

function requirePattern(value, pattern, path) {
  const normalized = requireString(value, path);
  if (!pattern.test(normalized)) throw new Error(`${path} has an invalid format`);
  return normalized;
}

function requireNonZeroHexPattern(value, pattern, path) {
  const normalized = requirePattern(value, pattern, path);
  const hex = normalized.includes(':')
    ? normalized.slice(normalized.indexOf(':') + 1)
    : normalized.replaceAll('-', '');
  if (/^0+$/.test(hex)) throw new Error(`${path} must not be all zeroes`);
  return normalized;
}

function requireTenantId(value, path) {
  return requirePattern(value, TENANT_ID_PATTERN, path);
}

function requireBackendLaneId(value, path) {
  const lane = requireString(value, path);
  if (!Object.hasOwn(BACKEND_LANE_DEFINITIONS, lane)) {
    throw new Error(`${path} must be ${Object.keys(BACKEND_LANE_DEFINITIONS).join(', ')}`);
  }
  return lane;
}

function requireExactString(value, expected, path) {
  const normalized = requireString(value, path);
  if (normalized !== expected) throw new Error(`${path} must be ${expected}`);
}

function requireExactInteger(value, expected, path) {
  if (value !== expected) throw new Error(`${path} must be ${expected}`);
}

function requireHttpsUrl(value, path) {
  const normalized = requireString(value, path);
  let parsed;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error(`${path} must be an absolute HTTPS URL`);
  }
  if (parsed.protocol !== 'https:') throw new Error(`${path} must be an absolute HTTPS URL`);
  return normalized.replace(/\/+$/, '');
}

function requireEpoch(value, path) {
  return requireString(value, path);
}

function requireEqual(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label} values must match`);
}

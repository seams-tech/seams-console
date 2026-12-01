#!/usr/bin/env node

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  BACKEND_COMPONENTS,
  componentSecretNames,
  readBackendLane,
  retiredGatewaySecretNames,
  tenantRootManagedBackupConfig,
} from './deployment-targets.mjs';
import { readMigrationSet } from './migration-fingerprint.mjs';
import {
  formatFailedCheck,
  isFailedCheck,
  isWalletSystemDeploymentReady,
  runReadinessChecks,
} from './deployment-smoke.mjs';
import {
  WALLET_REGIONS,
  accountsAuthWorker,
  isTrustedTokenKey,
  requireAllocatedAuthWorker,
  tokenKeyThumbprint,
  requireAllocatedWalletRegions,
  GATEWAY_WORKER_COMPATIBILITY_DATE,
  GATEWAY_WORKER_COMPATIBILITY_FLAGS,
} from '../packages/wallet-console-server-ts/scripts/gateway-deployment-config.mjs';
import { walletRuntimeWorkerNameFor } from '../packages/wallet-console-server-ts/scripts/render-d1-gateway-config.mjs';

// A deploy step that is not a component: it prepares an empty Cloudflare account.
const ACCOUNT_BOOTSTRAP = 'account-bootstrap';
const ROUTER_CREATION_DO_CLASS = 'RouterAbTenantRootCreationDurableObject';

const SCRIPT_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = path.resolve(SCRIPT_DIRECTORY, '..');
const requireFromWalletConsole = createRequire(
  path.join(REPOSITORY_ROOT, 'packages', 'wallet-console-server-ts', 'package.json'),
);
const WALLET_SERVER_ROOT = resolveWalletServerRoot();
const PACKAGED_ROUTER_ROOT = path.join(WALLET_SERVER_ROOT, 'cloudflare-router-ab');
const RELEASE_ROUTER_ROOT = path.join(REPOSITORY_ROOT, '.release-artifacts', 'router-ab-runtime');
const ROUTER_ROOT = resolveRouterRuntimeRoot();
const WALLET_SERVER_ARTIFACT_MANIFEST = readWalletServerArtifactManifest();
const WALLET_CONSOLE_ROOT = path.join(REPOSITORY_ROOT, 'packages', 'wallet-console-server-ts');
const GATEWAY_ROOT = WALLET_CONSOLE_ROOT;
const RENDER_WALLET_SYSTEM_CONFIG = path.join(
  WALLET_CONSOLE_ROOT,
  'scripts',
  'render-d1-gateway-config.mjs',
);
const APPLY_WALLET_SYSTEM_MIGRATIONS = path.join(
  WALLET_CONSOLE_ROOT,
  'scripts',
  'apply-remote-d1-migrations.mjs',
);
const GATEWAY_BUILD_CONFIG = path.join(
  GATEWAY_ROOT,
  '.wrangler',
  'generated',
  'gateway-build.jsonc',
);
const GATEWAY_GENERATED_ROOT = path.join(GATEWAY_ROOT, '.wrangler', 'generated');
const GATEWAY_BUNDLE = path.join(
  REPOSITORY_ROOT,
  '.release-artifacts',
  'gateway',
  'payload',
  'd1GatewayWorker.js',
);
const CONSOLE_BUILD_CONFIG = path.join(GATEWAY_GENERATED_ROOT, 'console-build.jsonc');
const CONSOLE_BUNDLE = path.join(
  REPOSITORY_ROOT,
  '.release-artifacts',
  'console',
  'payload',
  'd1ConsoleStagingWorker.js',
);
const WALLET_RUNTIME_BUILD_CONFIG = path.join(GATEWAY_GENERATED_ROOT, 'wallet-runtime-build.jsonc');
const AUTH_WORKER_BUILD_CONFIG = path.join(GATEWAY_GENERATED_ROOT, 'auth-worker-build.jsonc');
const AUTH_WORKER_BUNDLE = path.join(
  REPOSITORY_ROOT,
  '.release-artifacts',
  'auth-worker',
  'payload',
  'd1AuthWorker.js',
);
const WALLET_RUNTIME_BUNDLE = path.join(
  REPOSITORY_ROOT,
  '.release-artifacts',
  'wallet-runtime',
  'payload',
  'd1WalletRuntimeWorker.js',
);
const BACKEND_SMOKE_PATHS = Object.freeze([
  '/readyz',
  '/healthz',
  '/.well-known/router-ab-ceremony-jwks.json',
  '/router-ab/ed25519/healthz',
  '/router-ab/ecdsa-derivation/healthz',
]);
const GATEWAY_ROUTER_AB_PUBLIC_ENVIRONMENT_NAMES = Object.freeze([
  'DERIVER_A_ENVELOPE_HPKE_PUBLIC_KEY',
  'DERIVER_B_ENVELOPE_HPKE_PUBLIC_KEY',
  'SIGNING_WORKER_SERVER_OUTPUT_HPKE_PUBLIC_KEY',
]);
const PRIVATE_D1_DEPLOYMENTS = Object.freeze({
  'signing-worker': Object.freeze({
    binding: 'SIGNING_WORKER_PRIVATE_DB',
    databaseIdEnvironment: 'SIGNING_WORKER_PRIVATE_D1_ID',
    placeholders: Object.freeze({
      'staging-testnet': '__STAGING_TESTNET_SIGNING_WORKER_PRIVATE_D1_ID__',
      'production-testnet': '__PRODUCTION_TESTNET_SIGNING_WORKER_PRIVATE_D1_ID__',
      'production-mainnet': '__PRODUCTION_MAINNET_SIGNING_WORKER_PRIVATE_D1_ID__',
    }),
  }),
  'deriver-a': Object.freeze({
    binding: 'DERIVER_ROLE_PRIVATE_DB',
    databaseIdEnvironment: 'DERIVER_A_PRIVATE_D1_ID',
    placeholders: Object.freeze({
      'staging-testnet': '__STAGING_TESTNET_DERIVER_A_PRIVATE_D1_ID__',
      'production-testnet': '__PRODUCTION_TESTNET_DERIVER_A_PRIVATE_D1_ID__',
      'production-mainnet': '__PRODUCTION_MAINNET_DERIVER_A_PRIVATE_D1_ID__',
    }),
  }),
  'deriver-b': Object.freeze({
    binding: 'DERIVER_ROLE_PRIVATE_DB',
    databaseIdEnvironment: 'DERIVER_B_PRIVATE_D1_ID',
    placeholders: Object.freeze({
      'staging-testnet': '__STAGING_TESTNET_DERIVER_B_PRIVATE_D1_ID__',
      'production-testnet': '__PRODUCTION_TESTNET_DERIVER_B_PRIVATE_D1_ID__',
      'production-mainnet': '__PRODUCTION_MAINNET_DERIVER_B_PRIVATE_D1_ID__',
    }),
  }),
});

if (isDirectInvocation()) {
  main(process.argv.slice(2)).catch(handleFailure);
}

function resolveWalletServerRoot() {
  try {
    return path.dirname(requireFromWalletConsole.resolve('@seams/host/package.json'));
  } catch (error) {
    throw new Error(
      `@seams/host must be installed for hosted deployment: ${formatError(error)}`,
    );
  }
}

function readWalletServerArtifactManifest() {
  const manifestPath = path.join(WALLET_SERVER_ROOT, 'artifact-manifest.json');
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    throw new Error(`Unable to read @seams/host artifact manifest: ${formatError(error)}`);
  }
  if (
    manifest?.schemaVersion !== 'seams_wallet_server_artifact_manifest_v1' ||
    manifest?.package?.name !== '@seams/host' ||
    typeof manifest?.package?.version !== 'string' ||
    manifest.package.version.length === 0
  ) {
    throw new Error('@seams/host has an invalid artifact manifest');
  }
  return manifest;
}

function isDirectInvocation() {
  return (
    process.argv[1] &&
    path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
  );
}

async function main(args) {
  const options = parseArguments(args);
  const lane = readBackendLane(options.lane);
  if (options.operation !== 'plan') {
    requireProvisionedLane(lane);
    assertDeploymentBranch(lane);
  }
  // A lane that a shared Console serves smokes that Console but never builds, migrates or
  // deploys it (Refactor 261).
  if (
    options.component === 'console' &&
    options.operation !== 'smoke' &&
    lane.console.laneId !== lane.id
  ) {
    throw new Error(
      `${lane.id} has no Console of its own; its Console is deployed with --lane ${lane.console.laneId}`,
    );
  }
  switch (options.operation) {
    case 'plan':
      printPlan(lane, options.component);
      return;
    case 'build':
      buildBackend(lane, options.component);
      return;
    case 'preflight':
      preflightBackend(lane, options.component);
      return;
    case 'migrate':
      migrateBackend(lane, options.component);
      return;
    case 'deploy':
      await deployBackend(lane, options.component);
      return;
    case 'smoke':
      await smokeBackend(lane, options.component);
      return;
    default:
      throw new Error(`Unsupported backend operation: ${options.operation}`);
  }
}

function parseArguments(args) {
  const operation = String(args[0] || '').trim();
  const options = { operation, lane: '', component: '' };
  for (let index = 1; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--lane') {
      options.lane = requireArgumentValue(args, index, argument);
      index += 1;
      continue;
    }
    if (argument === '--component') {
      options.component = requireArgumentValue(args, index, argument);
      index += 1;
      continue;
    }
    throw new Error(
      `usage: deploy-backend.mjs <plan|build|preflight|migrate|deploy|smoke> --lane <lane>`,
    );
  }
  if (!['plan', 'build', 'preflight', 'migrate', 'deploy', 'smoke'].includes(operation)) {
    throw new Error(
      'usage: deploy-backend.mjs <plan|build|preflight|migrate|deploy|smoke> --lane <lane>',
    );
  }
  if (!options.lane)
    throw new Error('--lane is required (usage: deploy-backend.mjs <operation> --lane <lane>)');
  if (['preflight', 'deploy'].includes(operation)) {
    if (!options.component) throw new Error('--component is required');
    const deployStep = operation === 'deploy' && options.component === ACCOUNT_BOOTSTRAP;
    if (!deployStep && !BACKEND_COMPONENTS.includes(options.component)) {
      throw new Error(`unknown component: ${options.component}`);
    }
  } else if (['plan', 'build', 'migrate', 'smoke'].includes(operation)) {
    if (!['console', 'wallet-system', 'auth-worker'].includes(options.component)) {
      throw new Error(`--component must be console, wallet-system or auth-worker for ${operation}`);
    }
  } else if (options.component) {
    throw new Error('--component is not allowed for this operation');
  }
  return options;
}

function requireArgumentValue(args, index, name) {
  const value = String(args[index + 1] || '').trim();
  if (!value || value.startsWith('--')) throw new Error(`${name} requires a value`);
  return value;
}

function assertDeploymentBranch(lane) {
  const ref = resolveDeploymentRef();
  if (!ref) return;
  const expectedRef = `refs/heads/${lane.branch}`;
  if (ref !== expectedRef) {
    throw new Error(`lane ${lane.id} requires branch ${lane.branch}; received ${ref}`);
  }
}

function resolveDeploymentRef() {
  const ref = String(process.env.GITHUB_REF || '').trim();
  if (ref) return ref;
  const branch = String(process.env.GITHUB_REF_NAME || '').trim();
  return branch ? `refs/heads/${branch}` : '';
}

function requireProvisionedLane(lane) {
  switch (lane.provisioning.kind) {
    case 'provisioned':
      return lane.provisioning.gatewayDeploymentConfig;
    case 'pending':
      throw new Error(
        `lane ${lane.id} is pending provisioning; required values: ${lane.provisioning.requiredValues.join(', ')}`,
      );
    default:
      throw new Error(`Unsupported provisioning state for lane ${lane.id}`);
  }
}

function printPlan(lane, component) {
  const provisioningLines = provisioningPlanLines(lane);
  const header = [
    `Backend deployment plan: ${component} / ${lane.id}`,
    `Release: ${lane.release}`,
    `Network: ${lane.network}`,
    `Branch: ${lane.branch}`,
    ...provisioningLines,
  ];
  if (component === 'console') {
    process.stdout.write(
      `${[
        ...header,
        `Console D1: ${lane.resources.gateway.consoleD1Name}`,
        '',
        'Order:',
        '  1. build the Console Worker artifact',
        `  2. migrate ${lane.resources.gateway.consoleD1Name} (console D1)`,
        '  3. deploy Console',
        '  4. smoke Console readiness and CORS',
      ].join('\n')}\n`,
    );
    return;
  }
  if (component === 'auth-worker') {
    process.stdout.write(`${[...header, ...authWorkerPlanLines(lane)].join('\n')}\n`);
    return;
  }
  const signerD1Names = signerDatabaseNamesForProvisioning(lane.provisioning);
  const lines = [
    ...header,
    `Gateway: ${lane.resources.gateway.workerName}`,
    `Gateway origin: ${lane.gatewayOrigin}`,
    `Wallet origin: ${lane.walletOrigin}`,
    `Site origin: ${lane.site.origin}`,
    `Signer D1: ${signerD1Names}`,
    `Capabilities: ${formatCapabilities(lane)}`,
    '',
    'Order:',
    '  1. build the Wallet-system artifacts once and require the lane branch',
    `  2. migrate ${signerD1Names} (signer D1)`,
    '  3. migrate and deploy signing-worker, deriver-a, and deriver-b concurrently',
    '  4. deploy tenant-root-control-plane after the three workers',
    '  5. deploy router after the control plane and all three workers complete',
    '  6. deploy wallet-runtime after router',
    '  7. deploy gateway after router and wallet-runtime; an inert Worker first',
    '     holds each missing regional Gateway name, then the real Gateways replace it',
    '  8. smoke Gateway, Wallet runtime, and Router A/B endpoints',
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
}

/* `auth-worker: ready` once the lane names an Auth Worker whose D1 exists. The workflows read it. */
function authWorkerPlanLines(lane) {
  const authWorker =
    lane.provisioning.kind === 'provisioned'
      ? lane.provisioning.gatewayDeploymentConfig.resources.authWorker
      : undefined;
  if (!authWorker) return ['auth-worker: not configured'];
  return [
    `Auth Worker: ${authWorker.workerName} at ${authWorker.origin}`,
    `Auth D1: ${authWorker.d1.name} (${authWorker.d1.kind})`,
    authWorker.d1.kind === 'allocated' ? 'auth-worker: ready' : 'auth-worker: D1 pending',
  ];
}

function provisioningPlanLines(lane) {
  switch (lane.provisioning.kind) {
    case 'provisioned':
      return [
        'Provisioning: provisioned',
        `Runtime profile: ${lane.provisioning.gatewayDeploymentConfig.runtimeProfile.kind}`,
      ];
    case 'pending':
      return [
        'Provisioning: pending',
        `Runtime profile: ${lane.provisioning.runtimeProfileKind}`,
        `Required values: ${lane.provisioning.requiredValues.join(', ')}`,
      ];
    default:
      throw new Error(`Unsupported provisioning state for lane ${lane.id}`);
  }
}

function signerDatabaseNamesForProvisioning(provisioning) {
  switch (provisioning.kind) {
    case 'pending':
      return 'pending allocation';
    case 'provisioned':
      return Object.values(provisioning.gatewayDeploymentConfig.resources.regions)
        .map(signerDatabaseName)
        .join(', ');
    default:
      throw new Error('Unknown deployment provisioning state');
  }
}

function formatCapabilities(lane) {
  const names = ['billing', 'sponsoredExecution', 'signingSessionSeal'];
  const values = [];
  for (const name of names) {
    values.push(`${name}=${lane.capabilities[name].enabled ? 'enabled' : 'disabled'}`);
  }
  return values.join(', ');
}

function buildBackend(lane, component) {
  process.stdout.write(`Building ${component} backend lane ${lane.id} (${lane.network})\n`);
  runCommand('pnpm', ['install', '--frozen-lockfile']);
  runCommand('pnpm', ['-C', 'packages/console-server-ts', 'run', 'build']);
  runCommand('pnpm', ['-C', 'packages/wallet-console-server-ts', 'run', 'build']);
  if (component === 'console') {
    buildConsoleArtifact(lane);
    return;
  }
  if (component === 'auth-worker') {
    writeWorkerBuildConfig(
      AUTH_WORKER_BUILD_CONFIG,
      `seams-sdk-d1-auth-worker-build-${lane.id}`,
      'd1AuthWorker.ts',
    );
    bundleWorker(AUTH_WORKER_BUILD_CONFIG, AUTH_WORKER_BUNDLE, 'Auth Worker build entry');
    return;
  }
  buildWalletSystemArtifacts(lane);
}

function buildConsoleArtifact(lane) {
  writeWorkerBuildConfig(
    CONSOLE_BUILD_CONFIG,
    `seams-sdk-d1-console-build-${lane.id}`,
    'd1ConsoleStagingWorker.ts',
  );
  bundleWorker(CONSOLE_BUILD_CONFIG, CONSOLE_BUNDLE, 'Console build entry');
}

function buildWalletSystemArtifacts(lane) {
  stageRouterRuntimeArtifact();
  runCommand('pnpm', ['-C', 'packages/wallet-console-server-ts', 'run', 'd1:local:ensure-wasm']);
  writeWorkerBuildConfig(
    GATEWAY_BUILD_CONFIG,
    `seams-sdk-d1-gateway-build-${lane.id}`,
    'd1GatewayWorker.ts',
  );
  bundleWorker(GATEWAY_BUILD_CONFIG, GATEWAY_BUNDLE, 'Gateway build entry');
  writeWorkerBuildConfig(
    WALLET_RUNTIME_BUILD_CONFIG,
    `seams-sdk-d1-wallet-runtime-build-${lane.id}`,
    'd1WalletRuntimeWorker.ts',
  );
  bundleWorker(WALLET_RUNTIME_BUILD_CONFIG, WALLET_RUNTIME_BUNDLE, 'Wallet Runtime build entry');
}

/* Bundles one Worker of the Console package into a release artifact, with no upload. */
function bundleWorker(configPath, bundle, label) {
  fs.mkdirSync(path.dirname(bundle), { recursive: true });
  runCommand(
    'pnpm',
    [
      'exec',
      'wrangler',
      'deploy',
      '--dry-run',
      '--config',
      configPath,
      '--outdir',
      path.dirname(bundle),
      '--metafile',
      path.join(path.dirname(bundle), 'worker-meta.json'),
    ],
    { cwd: GATEWAY_ROOT },
  );
  assertFile(bundle, label);
}

function isRouterRuntimeRoot(directory) {
  return ['router', 'deriver-a', 'deriver-b', 'signing-worker', 'tenant-root-control-plane'].every(
    (role) => fs.existsSync(path.join(directory, 'build', role, 'worker', 'shim.mjs')),
  );
}

function resolveRouterRuntimeRoot() {
  for (const candidate of [RELEASE_ROUTER_ROOT, PACKAGED_ROUTER_ROOT]) {
    if (isRouterRuntimeRoot(candidate)) return candidate;
  }
  return PACKAGED_ROUTER_ROOT;
}

function stageRouterRuntimeArtifact() {
  if (!isRouterRuntimeRoot(PACKAGED_ROUTER_ROOT)) {
    throw new Error(
      `@seams/host is missing its packaged Cloudflare runtime at ${PACKAGED_ROUTER_ROOT}`,
    );
  }
  fs.rmSync(RELEASE_ROUTER_ROOT, { recursive: true, force: true });
  fs.cpSync(PACKAGED_ROUTER_ROOT, RELEASE_ROUTER_ROOT, { recursive: true });
}

function routerConfigPath(resource) {
  return path.join(ROUTER_ROOT, path.basename(resource.configPath));
}

/* The build config of a Worker entry under `src/router/cloudflare` of the Console package. */
function writeWorkerBuildConfig(configPath, name, entry) {
  const config = {
    name,
    main: path.join(
      REPOSITORY_ROOT,
      'packages/wallet-console-server-ts/src/router/cloudflare',
      entry,
    ),
    compatibility_date: GATEWAY_WORKER_COMPATIBILITY_DATE,
    compatibility_flags: GATEWAY_WORKER_COMPATIBILITY_FLAGS,
  };
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
}

function preflightBackend(lane, component, environment = process.env) {
  assertLaneResourceBindings(lane, component);
  if (component === 'auth-worker') {
    const { accounts } = requireAllocatedAuthWorker(requireProvisionedLane(lane));
    assertTrustedSigningKey(accounts, environment.AUTH_TOKEN_SIGNING_JWK);
  }
  if (component === 'gateway' || component === 'wallet-runtime') {
    requireAllocatedWalletRegions(requireProvisionedLane(lane));
  }
  const requiredNames = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'];
  requiredNames.push(...componentSecretNames(lane, component));
  for (const name of componentRuntimeRequirements(lane, component)) {
    requiredNames.push(name);
  }
  if (component === 'gateway' || component === 'wallet-runtime') {
    const config = requireProvisionedLane(lane);
    if (config.optional.nearRelayer) requiredNames.push('RELAYER_PRIVATE_KEY');
  }
  requireEnvironmentValues(unique(requiredNames), environment);
  verifyPrivateD1PrimaryLocation(lane, component, environment);
  assertExternalManagedBackupProvider(lane, component, environment);
  if (component === 'gateway' || component === 'wallet-runtime') {
    validateGatewayRouterAbPublicConfiguration(lane, environment);
  }
  if (component === 'gateway') warnDisabledGatewayIntegrations(environment);
  process.stdout.write(`Preflight passed: ${lane.id}/${component}\n`);
}

function privateD1Resource(lane, component) {
  return {
    'signing-worker': lane.resources.signingWorker,
    'deriver-a': lane.resources.deriverA,
    'deriver-b': lane.resources.deriverB,
  }[component];
}

function verifyPrivateD1PrimaryLocation(lane, component, environment) {
  const deployment = PRIVATE_D1_DEPLOYMENTS[component];
  const resource = privateD1Resource(lane, component);
  if (!deployment || !resource?.d1PrimaryColo) return;
  const databaseId = requireEnvironmentValue(deployment.databaseIdEnvironment, environment);
  const child = spawnSync(
    'pnpm',
    [
      'exec',
      'wrangler',
      'd1',
      'execute',
      databaseId,
      '--remote',
      '--json',
      '--command',
      'SELECT 1 AS ready',
    ],
    {
      cwd: REPOSITORY_ROOT,
      env: { ...environment, WRANGLER_SEND_METRICS: 'false' },
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
    },
  );
  if (child.error) throw child.error;
  if (child.status !== 0) {
    throw new Error(
      `${lane.id}/${component} could not verify its D1 primary location (status ${child.status})`,
    );
  }
  assertExpectedD1PrimaryLocation({
    raw: child.stdout,
    expectedColo: resource.d1PrimaryColo,
    label: `${lane.id}/${component}`,
  });
  process.stdout.write(
    `D1 primary verified: ${lane.id}/${component} colo=${resource.d1PrimaryColo}\n`,
  );
}

export function assertExpectedD1PrimaryLocation(input) {
  let parsed;
  try {
    parsed = JSON.parse(input.raw);
  } catch {
    throw new Error(`${input.label} D1 primary probe returned invalid JSON`);
  }
  const result = Array.isArray(parsed) ? parsed[0] : undefined;
  const meta = result?.meta;
  if (result?.success !== true || meta?.served_by_primary !== true) {
    throw new Error(`${input.label} D1 probe was not served by the primary`);
  }
  if (typeof meta.served_by_colo !== 'string' || !meta.served_by_colo) {
    throw new Error(`${input.label} D1 primary probe omitted served_by_colo`);
  }
  if (meta.served_by_colo !== input.expectedColo) {
    throw new Error(
      `${input.label} D1 primary must be in ${input.expectedColo}; received ${meta.served_by_colo}`,
    );
  }
}

function assertExternalManagedBackupProvider(lane, component, environment) {
  const role = {
    'deriver-a': 'a',
    'deriver-b': 'b',
  }[component];
  if (!role) return;
  const config = tenantRootManagedBackupConfig(lane, role);
  if (config.kind !== 'google_cloud_kms') return;
  const providerId = requireEnvironmentValue(config.providerIdEnvironmentName, environment);
  if (providerId !== config.expectedProviderId) {
    throw new Error(
      `${config.providerIdEnvironmentName} must be ${config.expectedProviderId} for ${lane.id}`,
    );
  }
}

function assertLaneResourceBindings(lane, component) {
  if (['gateway', 'console', 'wallet-runtime', 'auth-worker'].includes(component)) return;
  const resourceKey = {
    'signing-worker': 'signingWorker',
    'deriver-a': 'deriverA',
    'deriver-b': 'deriverB',
    router: 'router',
    'tenant-root-control-plane': 'tenantRootControlPlane',
  }[component];
  if (!resourceKey) throw new Error(`Unsupported backend component: ${component}`);
  const resource = lane.resources[resourceKey];
  const configPath = routerConfigPath(resource);
  assertFile(configPath, `Wrangler config for ${resource.workerName}`);
  const section = readWranglerWorkerSection(
    fs.readFileSync(configPath, 'utf8'),
    resource.deploymentEnvironment,
  );
  requireConfigLine(section, 'name', resource.workerName, `${lane.id}/${component} Worker`);
  assertExpectedWorkerServices(lane, component, section);
  assertExpectedPrivateD1Binding(lane, component, section);
  assertExpectedDurableObjectBindings(lane, component, section);
}

// A dropped or renamed Durable Object binding silently orphans tenant-root
// state, and a wrong script_name points a Deriver or the control plane at the
// wrong Router. Nothing checked either before this.
export function assertExpectedDurableObjectBindings(lane, component, section) {
  const routerScript = lane.resources.router.workerName;
  const expected = {
    router: { scriptName: undefined },
    'deriver-a': { scriptName: routerScript },
    'deriver-b': { scriptName: routerScript },
    'tenant-root-control-plane': { scriptName: routerScript },
    'signing-worker': undefined,
  }[component];
  if (!expected) return;
  const bindings = parseWranglerDurableObjectBindings(section);
  const binding = bindings.get('ROUTER_TENANT_ROOT_CREATION_DO');
  if (!binding) {
    throw new Error(
      `${lane.id}/${component} must bind ROUTER_TENANT_ROOT_CREATION_DO to RouterAbTenantRootCreationDurableObject`,
    );
  }
  if (binding.className !== 'RouterAbTenantRootCreationDurableObject') {
    throw new Error(
      `${lane.id}/${component} must bind ROUTER_TENANT_ROOT_CREATION_DO to RouterAbTenantRootCreationDurableObject`,
    );
  }
  if (binding.scriptName !== expected.scriptName) {
    throw new Error(
      expected.scriptName
        ? `${lane.id}/${component} must bind ROUTER_TENANT_ROOT_CREATION_DO to script ${expected.scriptName}`
        : `${lane.id}/${component} owns ROUTER_TENANT_ROOT_CREATION_DO and must not set script_name`,
    );
  }
  // Only the owning Router may declare the class migration. Wrangler declares
  // [[migrations]] once at the top level and named environments inherit it, so
  // this is a "must not" for non-owners rather than a "must" for the Router.
  if (
    expected.scriptName &&
    /^(?:new_sqlite_classes|new_classes)\s*=\s*\[[^\]]*"RouterAbTenantRootCreationDurableObject"/mu.test(
      section,
    )
  ) {
    throw new Error(
      `${lane.id}/${component} must not declare a Durable Object migration it does not own`,
    );
  }
}

export function parseWranglerDurableObjectBindings(section) {
  const bindings = new Map();
  // Both the inline array form and the [[...durable_objects.bindings]] table form.
  for (const match of section.matchAll(
    /\{[^}]*?name\s*=\s*"([^"]+)"[^}]*?class_name\s*=\s*"([^"]+)"([^}]*?)\}/gu,
  )) {
    const scriptName = /script_name\s*=\s*"([^"]+)"/u.exec(match[3]);
    bindings.set(match[1], { className: match[2], scriptName: scriptName?.[1] });
  }
  for (const match of section.matchAll(
    /\[\[(?:env\.[^.\]]+\.)?durable_objects\.bindings\]\]\n((?:[a-z_]+\s*=\s*"[^"]*"\n)+)/gu,
  )) {
    const body = match[1];
    const name = /^name\s*=\s*"([^"]+)"/mu.exec(body);
    const className = /^class_name\s*=\s*"([^"]+)"/mu.exec(body);
    const scriptName = /^script_name\s*=\s*"([^"]+)"/mu.exec(body);
    if (name && className) {
      bindings.set(name[1], { className: className[1], scriptName: scriptName?.[1] });
    }
  }
  return bindings;
}

function readWranglerWorkerSection(source, deploymentEnvironment) {
  if (deploymentEnvironment.kind === 'default') {
    return source.split(/\n\[env\./u, 1)[0];
  }
  const marker = `\n[env.${deploymentEnvironment.name}]`;
  const start = source.indexOf(marker);
  if (start < 0) {
    throw new Error(`Wrangler config is missing [env.${deploymentEnvironment.name}]`);
  }
  const sectionStart = start + 1;
  const nextEnvironment = source
    .slice(sectionStart)
    .search(/\n\[env\.[^.\]\r\n]+\][ \t]*(?:\r?\n|$)/u);
  return source.slice(
    sectionStart,
    nextEnvironment < 0 ? source.length : sectionStart + nextEnvironment,
  );
}

function requireConfigLine(section, key, expected, label) {
  const pattern = new RegExp(`^${key}\\s*=\\s*"([^"]+)"\\s*$`, 'mu');
  const match = pattern.exec(section);
  if (!match || match[1] !== expected) {
    throw new Error(`${label} must bind ${key}=${expected}`);
  }
}

export function assertExpectedWorkerServices(lane, component, section) {
  const expectedServices = {
    router: [
      ['DERIVER_A', lane.resources.deriverA.workerName],
      ['DERIVER_B', lane.resources.deriverB.workerName],
      ['SIGNING_WORKER', lane.resources.signingWorker.workerName],
      ['TENANT_ROOT_CONTROL_PLANE', lane.resources.tenantRootControlPlane.workerName],
    ],
    'deriver-a': [['DERIVER_B', lane.resources.deriverB.workerName]],
    'deriver-b': [['DERIVER_A', lane.resources.deriverA.workerName]],
    'signing-worker': [],
    // The control plane reaches the Router-owned creation Durable Object through
    // an external DO binding, not a service binding; it calls no Worker.
    'tenant-root-control-plane': [],
  }[component];
  const serviceBindings = parseWranglerServiceBindings(section);
  for (const [binding, service] of expectedServices) {
    if (serviceBindings.get(binding) !== service) {
      throw new Error(`${lane.id}/${component} must bind ${binding} to ${service}`);
    }
  }
}

export function parseWranglerServiceBindings(section) {
  const headerPattern = /^\[\[(?:[^\r\n]+?\.)?services\]\][ \t]*$/gmu;
  const headers = [...section.matchAll(headerPattern)];
  const bindings = new Map();
  for (let index = 0; index < headers.length; index += 1) {
    const start = headers[index].index;
    const end = headers[index + 1]?.index ?? section.length;
    const block = section.slice(start, end);
    const binding = /^binding\s*=\s*"([^"]+)"\s*$/mu.exec(block)?.[1];
    const service = /^service\s*=\s*"([^"]+)"\s*$/mu.exec(block)?.[1];
    if (!binding || !service) {
      throw new Error('Wrangler service binding blocks must define binding and service');
    }
    if (bindings.has(binding)) {
      throw new Error(`Wrangler service binding ${binding} is defined more than once`);
    }
    bindings.set(binding, service);
  }
  return bindings;
}

function assertExpectedPrivateD1Binding(lane, component, section) {
  const deployment = PRIVATE_D1_DEPLOYMENTS[component];
  if (!deployment) return;
  const suffix = {
    'staging-testnet': '-staging',
    'production-testnet': '-testnet',
    'production-mainnet': '',
  }[lane.id];
  const componentName =
    component === 'signing-worker' ? 'signing-worker' : `deriver-${component.slice(-1)}`;
  const expectedDatabaseName = `router-ab-${componentName}${suffix}-private`;
  requireConfigLine(
    section,
    'database_name',
    expectedDatabaseName,
    `${lane.id}/${component} private D1`,
  );
  const expectedPlaceholder = deployment.placeholders[lane.id];
  requireConfigLine(
    section,
    'database_id',
    expectedPlaceholder,
    `${lane.id}/${component} private D1`,
  );
}

function warnDisabledGatewayIntegrations(environment) {
  if (!String(environment.STRIPE_WEBHOOK_SECRET || '').trim()) {
    process.stderr.write(
      'Warning: Stripe webhook processing is disabled because STRIPE_WEBHOOK_SECRET is not configured.\n',
    );
  }
  process.stderr.write(
    'Warning: Console email delivery is disabled because no email provider is configured.\n',
  );
}

function componentRuntimeRequirements(lane, component) {
  switch (component) {
    case 'signing-worker':
      return [
        'SIGNING_WORKER_SERVER_OUTPUT_HPKE_PUBLIC_KEY',
        'SIGNING_WORKER_PRIVATE_D1_ID',
        'SIGNING_WORKER_PRIVATE_D1_KEK_PUBLIC_KEY',
        'SIGNING_WORKER_PRIVATE_D1_KEK_VERSION',
        'TENANT_ROOT_CONTROL_PLANE_ISSUER_VERIFYING_KEYS_JSON',
        'ROUTER_TENANT_ROOT_CREATION_ROLE_VERIFYING_KEYS_JSON',
      ];
    case 'deriver-a':
      return deriverRuntimeRequirements(lane, 'a');
    case 'deriver-b':
      return deriverRuntimeRequirements(lane, 'b');
    case 'router':
      return [
        'ROUTER_AB_JWT_JWKS_JSON',
        'DERIVER_A_ENVELOPE_HPKE_PUBLIC_KEY',
        'DERIVER_B_ENVELOPE_HPKE_PUBLIC_KEY',
        'SIGNING_WORKER_SERVER_OUTPUT_HPKE_PUBLIC_KEY',
        'TENANT_ROOT_CONTROL_PLANE_ISSUER_VERIFYING_KEYS_JSON',
        'TENANT_ROOT_CONTROL_PLANE_GRANT_AUTHORITY_VERIFYING_KEYS_JSON',
        'ROUTER_TENANT_ROOT_CREATION_ROLE_VERIFYING_KEYS_JSON',
        ...(lane.network === 'mainnet' ? ['ROUTER_AB_PROJECT_POLICY_BOOTSTRAP_JSON'] : []),
      ];
    case 'tenant-root-control-plane':
      return [
        ...(lane.id === 'production-mainnet' || lane.id === 'staging-testnet'
          ? ['TENANT_ROOT_RECOVERY_TRUST_BUNDLE_JSON', 'TENANT_ROOT_RECOVERY_TRUST_SNAPSHOT_JSON']
          : []),
        'TENANT_ROOT_CONTROL_PLANE_ISSUER_SIGNING_KEY_ID',
        'TENANT_ROOT_CONTROL_PLANE_ISSUER_VERIFYING_KEYS_JSON',
        'OPERATIONS_INCIDENT_VERIFYING_KEY_HEX',
        'DERIVER_A_CUSTODY_AUTHORITY_VERIFYING_KEY_HEX',
        'DERIVER_B_CUSTODY_AUTHORITY_VERIFYING_KEY_HEX',
        // Genesis: the authorities this issuer accepts and the retained public
        // role keyset whose active selectors name each ceremony signer.
        'TENANT_ROOT_CONTROL_PLANE_GRANT_AUTHORITY_VERIFYING_KEYS_JSON',
        'ROUTER_TENANT_ROOT_CREATION_ROLE_VERIFYING_KEYS_JSON',
      ];
    case 'console':
      return lane.id === 'production-mainnet' || lane.id === 'staging-testnet'
        ? ['TENANT_ROOT_RECOVERY_CERTIFICATES_JSON']
        : [];
    case 'auth-worker':
      return ['AUTH_EMAIL_FROM_ADDRESS'];
    case 'gateway':
    case 'wallet-runtime':
      return GATEWAY_ROUTER_AB_PUBLIC_ENVIRONMENT_NAMES;
    default:
      throw new Error(`Unsupported backend component: ${component}`);
  }
}

export function validateGatewayRouterAbPublicConfiguration(lane, environment = process.env) {
  const config = requireProvisionedLane(lane);
  const keyset = config.routerAb.publicKeyset;
  const expectedValues = {
    DERIVER_A_ENVELOPE_HPKE_PUBLIC_KEY: keyset.signer_envelope_hpke.current.deriver_a.public_key,
    DERIVER_B_ENVELOPE_HPKE_PUBLIC_KEY: keyset.signer_envelope_hpke.current.deriver_b.public_key,
    SIGNING_WORKER_SERVER_OUTPUT_HPKE_PUBLIC_KEY:
      keyset.signing_worker_server_output_hpke.public_key,
  };
  for (const name of GATEWAY_ROUTER_AB_PUBLIC_ENVIRONMENT_NAMES) {
    const actual = requireEnvironmentValue(name, environment);
    if (actual !== expectedValues[name]) {
      throw new Error(`${name} does not match the checked-in Gateway Router A/B keyset`);
    }
  }
}

function deriverRuntimeRequirements(lane, role) {
  const prefix = role === 'a' ? 'DERIVER_A' : 'DERIVER_B';
  const peerPrefix = role === 'a' ? 'DERIVER_B' : 'DERIVER_A';
  const managedBackup = tenantRootManagedBackupConfig(lane, role);
  return [
    `${prefix}_PRIVATE_D1_ID`,
    `${prefix}_ROLE_PRIVATE_D1_KEK_PUBLIC_KEY`,
    `${prefix}_ROLE_PRIVATE_D1_KEK_VERSION`,
    `${prefix}_ENVELOPE_HPKE_PUBLIC_KEY`,
    `${peerPrefix}_ENVELOPE_HPKE_PUBLIC_KEY`,
    `${prefix}_TENANT_ROOT_ONLINE_EPOCH_WRAPPING_KEY_REF`,
    `${prefix}_TENANT_ROOT_ONLINE_HPKE_PUBLIC_KEY`,
    managedBackup.providerIdEnvironmentName,
    managedBackup.keyVersionEnvironmentName,
    ...(managedBackup.kind === 'hpke'
      ? [managedBackup.publicEnvironmentName]
      : [`${prefix}_TENANT_ROOT_RECOVERY_KMS_KEY_RING`]),
    'TENANT_ROOT_CONTROL_PLANE_ISSUER_VERIFYING_KEYS_JSON',
    'TENANT_ROOT_CONTROL_PLANE_GRANT_AUTHORITY_VERIFYING_KEYS_JSON',
    `${prefix}_TENANT_ROOT_CREATION_SIGNING_KEY_ID`,
    'ROUTER_TENANT_ROOT_CREATION_ROLE_VERIFYING_KEYS_JSON',
  ];
}

function signerDatabaseName(resource) {
  return resource.signerD1.name;
}

function migrateBackend(lane, component) {
  if (component === 'console') {
    migrateRegionalBackend(lane, component, null);
    return;
  }
  if (component === 'auth-worker') {
    requireEnvironmentValues(['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']);
    const config = authWorkerConfigPath(lane.id);
    renderAuthWorkerConfig(lane.id, config);
    applyBackendMigration({
      database: 'AUTH_DB',
      config,
      directory: path.join(WALLET_SERVER_ROOT, walletServerMigration('auth').directory),
      expectedFingerprint: walletServerMigration('auth').fingerprint,
    });
    return;
  }
  requireAllocatedWalletRegions(requireProvisionedLane(lane));
  for (const region of WALLET_REGIONS) migrateRegionalBackend(lane, component, region);
}

function migrateRegionalBackend(lane, component, region) {
  requireEnvironmentValues(['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']);
  const gatewayConfig = gatewayConfigPath(lane.id, region);
  const consoleConfig = consoleConfigPath(lane.id);
  const migrations = {
    console: {
      database: 'CONSOLE_DB',
      config: consoleConfig,
      directory: path.join(
        REPOSITORY_ROOT,
        'packages',
        'wallet-console-server-ts',
        'migrations',
        'd1-console',
      ),
    },
    'wallet-system': {
      database: 'SIGNER_DB',
      config: gatewayConfig,
      directory: path.join(WALLET_SERVER_ROOT, 'migrations', 'd1-signer'),
      expectedFingerprint: walletServerMigration('signer').fingerprint,
    },
  };
  if (component === 'console') {
    renderConsoleConfig(lane.id, consoleConfig);
  } else {
    renderGatewayConfig(lane.id, region, gatewayConfig);
  }
  applyBackendMigration(migrations[component]);
}

function applyBackendMigration(migration) {
  const fingerprint =
    migration.expectedFingerprint ?? readMigrationSet(migration.directory).fingerprint;
  const migrationArgs = [
    APPLY_WALLET_SYSTEM_MIGRATIONS,
    '--database',
    migration.database,
    '--config',
    migration.config,
    '--migrations-dir',
    migration.directory,
    '--expected-fingerprint',
    fingerprint,
  ];
  runCommand('node', migrationArgs, { cwd: GATEWAY_ROOT });
}

async function deployBackend(lane, component) {
  if (component !== 'console') {
    assertWalletServerSecurityPolicy();
  }
  // The account bootstrap deploys the Router, so it passes the Router's checks.
  const checkedComponent = component === ACCOUNT_BOOTSTRAP ? 'router' : component;
  preflightBackend(lane, checkedComponent);
  validateDeploymentKeyPairs(lane, checkedComponent);
  switch (component) {
    case ACCOUNT_BOOTSTRAP:
      await bootstrapAccount(lane);
      return;
    case 'signing-worker':
      deploySigningWorker(lane);
      return;
    case 'deriver-a':
      deployDeriver(lane, 'a');
      return;
    case 'deriver-b':
      deployDeriver(lane, 'b');
      return;
    case 'router':
      deployMpcRouter(lane);
      return;
    case 'tenant-root-control-plane':
      deployTenantRootControlPlane(lane);
      return;
    case 'wallet-runtime':
      await requireServedTrustedKeys(lane);
      deployWalletRuntime(lane);
      return;
    case 'gateway':
      await requireServedTrustedKeys(lane);
      await deployGateway(lane);
      return;
    case 'console':
      deployConsole(lane);
      return;
    case 'auth-worker':
      deployAuthWorker(lane);
      return;
    default:
      throw new Error(`Unsupported backend component: ${component}`);
  }
}

function assertWalletServerSecurityPolicy() {
  if (WALLET_SERVER_ARTIFACT_MANIFEST.walletSecurityPolicy !== 'scoped_seals_and_owner_proofs_v1') {
    throw new Error(
      'The pinned @seams/host release lacks scoped seals and owner proofs. Publish the updated Wallet Server release and update the exact package pin before deploying.',
    );
  }
}

export function validateDeploymentKeyPairs(lane, component, environment = process.env) {
  switch (component) {
    case 'deriver-a':
      assertX25519KeyPair(
        'DERIVER_A_ENVELOPE_HPKE_PRIVATE_KEY',
        'hpke-x25519-private-v1:',
        'DERIVER_A_ENVELOPE_HPKE_PUBLIC_KEY',
        environment,
      );
      assertX25519KeyPair(
        'DERIVER_A_ROLE_PRIVATE_D1_KEK',
        'hpke-x25519-role-private-d1-private-v1:',
        'DERIVER_A_ROLE_PRIVATE_D1_KEK_PUBLIC_KEY',
        environment,
      );
      assertX25519KeyPair(
        'DERIVER_A_TENANT_ROOT_ONLINE_HPKE_PRIVATE_KEY',
        'hpke-x25519-private-v1:',
        'DERIVER_A_TENANT_ROOT_ONLINE_HPKE_PUBLIC_KEY',
        environment,
      );
      validateManagedBackupKeyPair(lane, 'a', environment);
      assertEd25519RoleKeySet(
        'DERIVER_A_TENANT_ROOT_CREATION_SIGNING_KEY',
        'DERIVER_A_TENANT_ROOT_CREATION_SIGNING_KEY_ID',
        'ROUTER_TENANT_ROOT_CREATION_ROLE_VERIFYING_KEYS_JSON',
        'deriver_a',
        environment,
      );
      return;
    case 'deriver-b':
      assertX25519KeyPair(
        'DERIVER_B_ENVELOPE_HPKE_PRIVATE_KEY',
        'hpke-x25519-private-v1:',
        'DERIVER_B_ENVELOPE_HPKE_PUBLIC_KEY',
        environment,
      );
      assertX25519KeyPair(
        'DERIVER_B_ROLE_PRIVATE_D1_KEK',
        'hpke-x25519-role-private-d1-private-v1:',
        'DERIVER_B_ROLE_PRIVATE_D1_KEK_PUBLIC_KEY',
        environment,
      );
      assertX25519KeyPair(
        'DERIVER_B_TENANT_ROOT_ONLINE_HPKE_PRIVATE_KEY',
        'hpke-x25519-private-v1:',
        'DERIVER_B_TENANT_ROOT_ONLINE_HPKE_PUBLIC_KEY',
        environment,
      );
      validateManagedBackupKeyPair(lane, 'b', environment);
      assertEd25519RoleKeySet(
        'DERIVER_B_TENANT_ROOT_CREATION_SIGNING_KEY',
        'DERIVER_B_TENANT_ROOT_CREATION_SIGNING_KEY_ID',
        'ROUTER_TENANT_ROOT_CREATION_ROLE_VERIFYING_KEYS_JSON',
        'deriver_b',
        environment,
      );
      return;
    case 'signing-worker':
      assertX25519KeyPair(
        'SIGNING_WORKER_SERVER_OUTPUT_HPKE_PRIVATE_KEY',
        'hpke-x25519-server-output-private-v1:',
        'SIGNING_WORKER_SERVER_OUTPUT_HPKE_PUBLIC_KEY',
        environment,
      );
      assertX25519KeyPair(
        'SIGNING_WORKER_PRIVATE_D1_KEK',
        'hpke-x25519-server-output-private-v1:',
        'SIGNING_WORKER_PRIVATE_D1_KEK_PUBLIC_KEY',
        environment,
      );
      return;
    case 'tenant-root-control-plane':
      assertEd25519IssuerKeySet(
        'TENANT_ROOT_CONTROL_PLANE_ISSUER_SIGNING_KEY',
        'TENANT_ROOT_CONTROL_PLANE_ISSUER_SIGNING_KEY_ID',
        'TENANT_ROOT_CONTROL_PLANE_ISSUER_VERIFYING_KEYS_JSON',
        environment,
      );
      return;
    case 'gateway':
    case 'router':
    case 'console':
    case 'wallet-runtime':
    case 'auth-worker':
      return;
    default:
      throw new Error(`Unsupported backend component: ${component}`);
  }
}

function validateManagedBackupKeyPair(lane, role, environment) {
  const config = tenantRootManagedBackupConfig(lane, role);
  if (config.kind !== 'hpke') return;
  assertX25519KeyPair(
    config.privateSecretName,
    'hpke-x25519-private-v1:',
    config.publicEnvironmentName,
    environment,
  );
}

// Ed25519 seed (base64url, 32 bytes) must reproduce the verifying key that the
// public keyset publishes under the configured key id. Mirrors the X25519
// pairing check so a mismatched issuer never deploys.
export function assertEd25519IssuerKeySet(secretName, keyIdName, keySetName, environment) {
  const seedText = String(environment[secretName] || '');
  const keyId = String(environment[keyIdName] || '').trim();
  const keySetText = String(environment[keySetName] || '');
  if (!seedText) throw new Error(`${secretName} is required`);
  if (!keyId) throw new Error(`${keyIdName} is required`);
  const seed = Buffer.from(seedText, 'base64url');
  if (seed.length !== 32 || Buffer.from(seed).toString('base64url') !== seedText) {
    throw new Error(`${secretName} must be a base64url 32-byte Ed25519 seed`);
  }
  let keySet;
  try {
    keySet = JSON.parse(keySetText);
  } catch {
    throw new Error(`${keySetName} must be valid JSON`);
  }
  if (
    !keySet ||
    typeof keySet !== 'object' ||
    !Array.isArray(keySet.keys) ||
    Object.keys(keySet).length !== 1 ||
    keySet.keys.length < 1 ||
    keySet.keys.length > 32
  ) {
    throw new Error(`${keySetName} must be {"keys":[...]} with between one and 32 keys`);
  }
  const ids = new Set();
  let published;
  for (const entry of keySet.keys) {
    if (
      !entry ||
      typeof entry !== 'object' ||
      Object.keys(entry).length !== 2 ||
      typeof entry.issuer_key_id !== 'string' ||
      typeof entry.verifying_key_hex !== 'string' ||
      !/^[0-9a-f]{64}$/u.test(entry.verifying_key_hex)
    ) {
      throw new Error(
        `${keySetName} entries must carry issuer_key_id and a 32-byte lowercase verifying_key_hex`,
      );
    }
    if (ids.has(entry.issuer_key_id)) {
      throw new Error(`${keySetName} repeats issuer key id ${entry.issuer_key_id}`);
    }
    ids.add(entry.issuer_key_id);
    if (entry.issuer_key_id === keyId) published = entry.verifying_key_hex;
  }
  if (!published) throw new Error(`${keySetName} does not contain ${keyIdName} ${keyId}`);
  // PKCS#8 wrapper for a raw Ed25519 seed: fixed 16-byte prefix + seed.
  const pkcs8 = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]);
  const privateKey = createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' });
  const derived = decodeBase64UrlFixed(
    createPublicKey(privateKey).export({ format: 'jwk' }).x,
    32,
    `${secretName} public key`,
  ).toString('hex');
  if (derived !== published) {
    throw new Error(`${secretName} does not match ${keySetName} entry ${keyId}`);
  }
}

// A Deriver's role creation seed must reproduce the verifying key the role
// keyset publishes under its role and key id. The keyset carries both roles,
// so the entry is selected by role first and its id must match exactly.
export function assertEd25519RoleKeySet(secretName, keyIdName, keySetName, role, environment) {
  const seedText = String(environment[secretName] || '');
  const keyId = String(environment[keyIdName] || '').trim();
  const keySetText = String(environment[keySetName] || '');
  if (!seedText) throw new Error(`${secretName} is required`);
  if (!keyId) throw new Error(`${keyIdName} is required`);
  const seed = Buffer.from(seedText, 'base64url');
  if (seed.length !== 32 || Buffer.from(seed).toString('base64url') !== seedText) {
    throw new Error(`${secretName} must be a base64url 32-byte Ed25519 seed`);
  }
  let keySet;
  try {
    keySet = JSON.parse(keySetText);
  } catch {
    throw new Error(`${keySetName} must be valid JSON`);
  }
  if (
    !keySet ||
    typeof keySet !== 'object' ||
    !Array.isArray(keySet.keys) ||
    Object.keys(keySet).length !== 3 ||
    !Object.hasOwn(keySet, 'active_deriver_a_signing_key_id') ||
    !Object.hasOwn(keySet, 'active_deriver_b_signing_key_id') ||
    typeof keySet.active_deriver_a_signing_key_id !== 'string' ||
    typeof keySet.active_deriver_b_signing_key_id !== 'string' ||
    keySet.keys.length < 2 ||
    keySet.keys.length > 64
  ) {
    throw new Error(
      `${keySetName} must carry both active role selectors and between two and 64 keys`,
    );
  }
  const ids = new Set();
  const verifiers = new Set();
  const roleIds = new Map([
    ['deriver_a', new Set()],
    ['deriver_b', new Set()],
  ]);
  let published;
  for (const entry of keySet.keys) {
    if (
      !entry ||
      typeof entry !== 'object' ||
      Object.keys(entry).length !== 3 ||
      (entry.role !== 'deriver_a' && entry.role !== 'deriver_b') ||
      typeof entry.signing_key_id !== 'string' ||
      typeof entry.verifying_key_hex !== 'string' ||
      !/^[0-9a-f]{64}$/u.test(entry.verifying_key_hex)
    ) {
      throw new Error(
        `${keySetName} entries must carry role, signing_key_id, and a 32-byte lowercase verifying_key_hex`,
      );
    }
    if (ids.has(entry.signing_key_id)) {
      throw new Error(`${keySetName} repeats signing key id ${entry.signing_key_id}`);
    }
    if (verifiers.has(entry.verifying_key_hex)) {
      throw new Error(`${keySetName} repeats a verifying key across entries`);
    }
    ids.add(entry.signing_key_id);
    verifiers.add(entry.verifying_key_hex);
    roleIds.get(entry.role).add(entry.signing_key_id);
    if (entry.role === role && entry.signing_key_id === keyId) published = entry.verifying_key_hex;
  }
  for (const [publishedRole, activeField] of [
    ['deriver_a', 'active_deriver_a_signing_key_id'],
    ['deriver_b', 'active_deriver_b_signing_key_id'],
  ]) {
    if (!roleIds.get(publishedRole).has(keySet[activeField])) {
      throw new Error(`${keySetName} ${activeField} does not name a retained ${publishedRole} key`);
    }
  }
  const activeField =
    role === 'deriver_a' ? 'active_deriver_a_signing_key_id' : 'active_deriver_b_signing_key_id';
  if (keySet[activeField] !== keyId) {
    throw new Error(`${keyIdName} ${keyId} is not the active key for ${role}`);
  }
  if (!published)
    throw new Error(`${keySetName} does not publish ${keyIdName} ${keyId} for ${role}`);
  const pkcs8 = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]);
  const privateKey = createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' });
  const derived = decodeBase64UrlFixed(
    createPublicKey(privateKey).export({ format: 'jwk' }).x,
    32,
    `${secretName} public key`,
  ).toString('hex');
  if (derived !== published) {
    throw new Error(`${secretName} does not match ${keySetName} entry ${keyId}`);
  }
}

function decodeBase64UrlFixed(value, expectedLength, label) {
  const bytes = Buffer.from(String(value || ''), 'base64url');
  if (bytes.length !== expectedLength) throw new Error(`${label} must be ${expectedLength} bytes`);
  return bytes;
}

function assertX25519KeyPair(privateName, privatePrefix, publicName, environment) {
  const privateValue = requireEnvironmentValue(privateName, environment);
  if (!privateValue.startsWith(privatePrefix)) {
    throw new Error(`${privateName} must use the ${privatePrefix} format`);
  }
  const privateKeyHex = privateValue.slice(privatePrefix.length);
  if (!/^[0-9a-f]{64}$/u.test(privateKeyHex)) {
    throw new Error(`${privateName} must contain 32 lowercase hexadecimal bytes`);
  }
  const expectedPublicKey = requireEnvironmentValue(publicName, environment);
  const derivedPublicKey = deriveX25519PublicKey(privateKeyHex);
  if (derivedPublicKey !== expectedPublicKey) {
    throw new Error(`${privateName} does not match ${publicName}`);
  }
}

function deriveX25519PublicKey(privateKeyHex) {
  // Node imports a raw X25519 scalar after it is wrapped in the fixed PKCS#8 header.
  const pkcs8Prefix = Buffer.from('302e020100300506032b656e04220420', 'hex');
  const privateKey = createPrivateKey({
    key: Buffer.concat([pkcs8Prefix, Buffer.from(privateKeyHex, 'hex')]),
    format: 'der',
    type: 'pkcs8',
  });
  const publicKey = createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
  return `x25519:${publicKey.subarray(-32).toString('hex')}`;
}

function deploySigningWorker(lane) {
  const resource = lane.resources.signingWorker;
  const configPath = renderPrivateD1WorkerConfig(lane, resource, 'signing-worker');
  migratePrivateD1(resource, configPath, 'signing-worker');
  const args = workerDeployArguments(resource, configPath);
  args.push(
    '--var',
    `SIGNING_WORKER_SERVER_OUTPUT_HPKE_PUBLIC_KEY:${requireEnvironmentValue('SIGNING_WORKER_SERVER_OUTPUT_HPKE_PUBLIC_KEY')}`,
    '--var',
    `SIGNING_WORKER_PRIVATE_D1_KEK_PUBLIC_KEY:${requireEnvironmentValue('SIGNING_WORKER_PRIVATE_D1_KEK_PUBLIC_KEY')}`,
    '--var',
    `SIGNING_WORKER_PRIVATE_D1_KEK_VERSION:${requireEnvironmentValue('SIGNING_WORKER_PRIVATE_D1_KEK_VERSION')}`,
    '--var',
    `TENANT_ROOT_CONTROL_PLANE_ISSUER_VERIFYING_KEYS_JSON:${requireEnvironmentValue('TENANT_ROOT_CONTROL_PLANE_ISSUER_VERIFYING_KEYS_JSON')}`,
    '--var',
    `ROUTER_TENANT_ROOT_CREATION_ROLE_VERIFYING_KEYS_JSON:${requireEnvironmentValue('ROUTER_TENANT_ROOT_CREATION_ROLE_VERIFYING_KEYS_JSON')}`,
    '--var',
    `SIGNING_WORKER_PRIVATE_D1_ENVIRONMENT:${lane.id}`,
  );
  deployWorkerWithSecrets(lane, 'signing-worker', args);
}

function deployDeriver(lane, role) {
  const resource = role === 'a' ? lane.resources.deriverA : lane.resources.deriverB;
  const prefix = role === 'a' ? 'DERIVER_A' : 'DERIVER_B';
  const managedBackup = tenantRootManagedBackupConfig(lane, role);
  const component = `deriver-${role}`;
  const configPath = renderPrivateD1WorkerConfig(lane, resource, component);
  migratePrivateD1(resource, configPath, component);
  const args = workerDeployArguments(resource, configPath);
  args.push(
    '--var',
    `DERIVER_A_ENVELOPE_HPKE_PUBLIC_KEY:${requireEnvironmentValue('DERIVER_A_ENVELOPE_HPKE_PUBLIC_KEY')}`,
    '--var',
    `DERIVER_B_ENVELOPE_HPKE_PUBLIC_KEY:${requireEnvironmentValue('DERIVER_B_ENVELOPE_HPKE_PUBLIC_KEY')}`,
    '--var',
    `DERIVER_ROLE_PRIVATE_D1_KEK_PUBLIC_KEY:${requireEnvironmentValue(`${prefix}_ROLE_PRIVATE_D1_KEK_PUBLIC_KEY`)}`,
    '--var',
    `DERIVER_ROLE_PRIVATE_D1_KEK_VERSION:${requireEnvironmentValue(`${prefix}_ROLE_PRIVATE_D1_KEK_VERSION`)}`,
    '--var',
    `DERIVER_ROLE_PRIVATE_D1_ENVIRONMENT:${lane.id}`,
    '--var',
    `${prefix}_TENANT_ROOT_ONLINE_EPOCH_WRAPPING_KEY_REF:${requireEnvironmentValue(`${prefix}_TENANT_ROOT_ONLINE_EPOCH_WRAPPING_KEY_REF`)}`,
    '--var',
    `${prefix}_TENANT_ROOT_ONLINE_HPKE_PUBLIC_KEY:${requireEnvironmentValue(`${prefix}_TENANT_ROOT_ONLINE_HPKE_PUBLIC_KEY`)}`,
    '--var',
    `${prefix}_TENANT_ROOT_ONLINE_HPKE_PRIVATE_KEY_BINDING:${prefix}_TENANT_ROOT_ONLINE_HPKE_PRIVATE_KEY`,
    '--var',
    `${managedBackup.providerIdEnvironmentName}:${requireEnvironmentValue(managedBackup.providerIdEnvironmentName)}`,
    '--var',
    `${managedBackup.keyVersionEnvironmentName}:${requireEnvironmentValue(managedBackup.keyVersionEnvironmentName)}`,
    '--var',
    `TENANT_ROOT_CONTROL_PLANE_ISSUER_VERIFYING_KEYS_JSON:${requireEnvironmentValue('TENANT_ROOT_CONTROL_PLANE_ISSUER_VERIFYING_KEYS_JSON')}`,
    '--var',
    `TENANT_ROOT_CONTROL_PLANE_GRANT_AUTHORITY_VERIFYING_KEYS_JSON:${requireEnvironmentValue('TENANT_ROOT_CONTROL_PLANE_GRANT_AUTHORITY_VERIFYING_KEYS_JSON')}`,
    '--var',
    `${prefix}_TENANT_ROOT_CREATION_SIGNING_KEY_BINDING:${prefix}_TENANT_ROOT_CREATION_SIGNING_KEY`,
    '--var',
    `${prefix}_TENANT_ROOT_CREATION_SIGNING_KEY_ID:${requireEnvironmentValue(`${prefix}_TENANT_ROOT_CREATION_SIGNING_KEY_ID`)}`,
    '--var',
    `ROUTER_TENANT_ROOT_CREATION_ROLE_VERIFYING_KEYS_JSON:${requireEnvironmentValue('ROUTER_TENANT_ROOT_CREATION_ROLE_VERIFYING_KEYS_JSON')}`,
  );
  if (managedBackup.kind === 'hpke') {
    args.push(
      '--var',
      `${managedBackup.publicEnvironmentName}:${requireEnvironmentValue(managedBackup.publicEnvironmentName)}`,
      '--var',
      `${managedBackup.privateBindingEnvironmentName}:${managedBackup.privateSecretName}`,
    );
  } else {
    args.push(
      '--var',
      `${managedBackup.credentialsBindingEnvironmentName}:${managedBackup.credentialsSecretName}`,
      '--var',
      `${prefix}_TENANT_ROOT_RECOVERY_KMS_KEY_RING:${requireEnvironmentValue(`${prefix}_TENANT_ROOT_RECOVERY_KMS_KEY_RING`)}`,
    );
  }
  deployWorkerWithSecrets(lane, component, args);
}

function deployTenantRootControlPlane(lane) {
  // Sole holder of the R120 issuer private signing key. In an existing
  // environment the Router already exists, so this Worker's external Durable
  // Object binding resolves immediately; it deploys BEFORE the Router so the
  // Router's service binding to it resolves on the Router's next deploy.
  const resource = lane.resources.tenantRootControlPlane;
  const args = workerDeployArguments(resource);
  args.push(
    '--var',
    `TENANT_ROOT_CONTROL_PLANE_ISSUER_SIGNING_KEY_ID:${requireEnvironmentValue('TENANT_ROOT_CONTROL_PLANE_ISSUER_SIGNING_KEY_ID')}`,
    '--var',
    `TENANT_ROOT_CONTROL_PLANE_ISSUER_VERIFYING_KEYS_JSON:${requireEnvironmentValue('TENANT_ROOT_CONTROL_PLANE_ISSUER_VERIFYING_KEYS_JSON')}`,
    '--var',
    `TENANT_ROOT_CONTROL_PLANE_GRANT_AUTHORITY_VERIFYING_KEYS_JSON:${requireEnvironmentValue('TENANT_ROOT_CONTROL_PLANE_GRANT_AUTHORITY_VERIFYING_KEYS_JSON')}`,
    '--var',
    `OPERATIONS_INCIDENT_VERIFYING_KEY_HEX:${requireEnvironmentValue('OPERATIONS_INCIDENT_VERIFYING_KEY_HEX')}`,
    '--var',
    `DERIVER_A_CUSTODY_AUTHORITY_VERIFYING_KEY_HEX:${requireEnvironmentValue('DERIVER_A_CUSTODY_AUTHORITY_VERIFYING_KEY_HEX')}`,
    '--var',
    `DERIVER_B_CUSTODY_AUTHORITY_VERIFYING_KEY_HEX:${requireEnvironmentValue('DERIVER_B_CUSTODY_AUTHORITY_VERIFYING_KEY_HEX')}`,
    '--var',
    `ROUTER_TENANT_ROOT_CREATION_ROLE_VERIFYING_KEYS_JSON:${requireEnvironmentValue('ROUTER_TENANT_ROOT_CREATION_ROLE_VERIFYING_KEYS_JSON')}`,
  );
  if (lane.id === 'production-mainnet' || lane.id === 'staging-testnet') {
    for (const name of [
      'TENANT_ROOT_RECOVERY_TRUST_BUNDLE_JSON',
      'TENANT_ROOT_RECOVERY_TRUST_SNAPSHOT_JSON',
    ]) {
      args.push('--var', `${name}:${requireEnvironmentValue(name)}`);
    }
  }
  deployWorkerWithSecrets(lane, 'tenant-root-control-plane', args);
}

function deployMpcRouter(lane) {
  const resource = lane.resources.router;
  const args = workerDeployArguments(resource);
  args.push(
    '--var',
    `ROUTER_JWT_ISSUER:${lane.gatewayOrigin}`,
    '--var',
    'ROUTER_JWT_AUDIENCE:router-ab',
    '--var',
    `ROUTER_JWT_JWKS_JSON:${requireEnvironmentValue('ROUTER_AB_JWT_JWKS_JSON')}`,
    '--var',
    `DERIVER_A_ENVELOPE_HPKE_PUBLIC_KEY:${requireEnvironmentValue('DERIVER_A_ENVELOPE_HPKE_PUBLIC_KEY')}`,
    '--var',
    `DERIVER_B_ENVELOPE_HPKE_PUBLIC_KEY:${requireEnvironmentValue('DERIVER_B_ENVELOPE_HPKE_PUBLIC_KEY')}`,
    '--var',
    `SIGNING_WORKER_SERVER_OUTPUT_HPKE_PUBLIC_KEY:${requireEnvironmentValue('SIGNING_WORKER_SERVER_OUTPUT_HPKE_PUBLIC_KEY')}`,
    '--var',
    `TENANT_ROOT_CONTROL_PLANE_ISSUER_VERIFYING_KEYS_JSON:${requireEnvironmentValue('TENANT_ROOT_CONTROL_PLANE_ISSUER_VERIFYING_KEYS_JSON')}`,
    '--var',
    `TENANT_ROOT_CONTROL_PLANE_GRANT_AUTHORITY_VERIFYING_KEYS_JSON:${requireEnvironmentValue('TENANT_ROOT_CONTROL_PLANE_GRANT_AUTHORITY_VERIFYING_KEYS_JSON')}`,
    '--var',
    `ROUTER_TENANT_ROOT_CREATION_ROLE_VERIFYING_KEYS_JSON:${requireEnvironmentValue('ROUTER_TENANT_ROOT_CREATION_ROLE_VERIFYING_KEYS_JSON')}`,
  );
  if (lane.network === 'mainnet') {
    args.push(
      '--var',
      `ROUTER_PROJECT_POLICY_BOOTSTRAP_JSON:${requireEnvironmentValue('ROUTER_AB_PROJECT_POLICY_BOOTSTRAP_JSON')}`,
    );
  }
  deployWorkerWithSecrets(lane, 'router', args);
}

function consoleConfigPath(laneId) {
  return path.join(GATEWAY_GENERATED_ROOT, `console.${laneId}.jsonc`);
}

function consoleSecretsPath(laneId) {
  return path.join(GATEWAY_GENERATED_ROOT, `console-secrets.${laneId}.json`);
}

function walletRuntimeConfigPath(laneId, region) {
  return path.join(GATEWAY_GENERATED_ROOT, `wallet-runtime.${laneId}.${region}.jsonc`);
}

function walletRuntimeSecretsPath(laneId) {
  return path.join(GATEWAY_GENERATED_ROOT, `wallet-runtime-secrets.${laneId}.json`);
}

// All regional service targets must exist before updating their callers.
function deployConsole(lane) {
  const consoleConfig = consoleConfigPath(lane.id);
  const consoleSecrets = consoleSecretsPath(lane.id);
  runCommand(
    'node',
    [
      RENDER_WALLET_SYSTEM_CONFIG,
      '--lane',
      lane.id,
      '--worker',
      'console',
      '--output',
      consoleConfig,
    ],
    { cwd: GATEWAY_ROOT },
  );
  runCommand('node', ['scripts/write-console-secrets-file.mjs', '--output', consoleSecrets], {
    cwd: GATEWAY_ROOT,
    env: buildEnvironment({ DEPLOYMENT_LANE: lane.id }),
  });
  assertFile(CONSOLE_BUNDLE, 'Console build entry');
  runCommand(
    'pnpm',
    [
      'exec',
      'wrangler',
      'deploy',
      CONSOLE_BUNDLE,
      '--no-bundle',
      '--config',
      consoleConfig,
      '--secrets-file',
      consoleSecrets,
      '--message',
      process.env.DEPLOY_SHA || `runtime-${lane.id}`,
    ],
    { cwd: GATEWAY_ROOT },
  );
}

function authWorkerConfigPath(laneId) {
  return path.join(GATEWAY_GENERATED_ROOT, `auth-worker.${laneId}.jsonc`);
}

function renderAuthWorkerConfig(laneId, outputPath) {
  runCommand(
    'node',
    [
      RENDER_WALLET_SYSTEM_CONFIG,
      '--lane',
      laneId,
      '--worker',
      'auth-worker',
      '--output',
      outputPath,
    ],
    { cwd: GATEWAY_ROOT },
  );
}

/* The Auth Worker after the Console that it binds; its secrets come from the lane's environment. */
function deployAuthWorker(lane) {
  const config = authWorkerConfigPath(lane.id);
  renderAuthWorkerConfig(lane.id, config);
  assertFile(AUTH_WORKER_BUNDLE, 'Auth Worker build entry');
  deployWorkerWithSecrets(
    lane,
    'auth-worker',
    [
      'exec',
      'wrangler',
      'deploy',
      AUTH_WORKER_BUNDLE,
      '--no-bundle',
      '--config',
      config,
      '--message',
      process.env.DEPLOY_SHA || `runtime-${lane.id}`,
    ],
    GATEWAY_ROOT,
  );
}

/* The public part of the signing key must be a key that the Gateways trust, before a Worker signs
   with it. */
export function assertTrustedSigningKey(accounts, signingJwk) {
  if (accounts.kind === 'off') return;
  const { x, y } = JSON.parse(String(signingJwk || '{}'));
  const key = { kty: 'EC', crv: 'P-256', alg: 'ES256', use: 'sig', x, y };
  if (!isTrustedTokenKey(accounts, { ...key, kid: tokenKeyThumbprint(key) }))
    throw new Error('AUTH_TOKEN_SIGNING_JWK is not a key that the Gateways trust');
}

/* A Gateway that trusts a wrong key refuses each email unlock, so the running Auth Worker must
   serve the keys of the lane before a Gateway deploys. */
async function requireServedTrustedKeys(lane) {
  const authWorker = accountsAuthWorker(requireProvisionedLane(lane));
  if (!authWorker) return;
  const url = new URL('/.well-known/jwks.json', authWorker.origin);
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!(await isAuthWorkerKeySet(response, authWorker.accounts)))
    throw new Error(`${url} does not serve the keys that the Gateways would trust`);
}

function deployWalletRuntime(lane) {
  requireAllocatedWalletRegions(requireProvisionedLane(lane));
  for (const region of WALLET_REGIONS) deployRegionalWalletRuntime(lane, region);
}

function deployRegionalWalletRuntime(lane, region) {
  const runtimeConfig = walletRuntimeConfigPath(lane.id, region);
  const runtimeSecrets = walletRuntimeSecretsPath(lane.id);
  renderWalletRuntimeConfig(lane.id, region, runtimeConfig);
  assertFile(WALLET_RUNTIME_BUNDLE, 'Wallet Runtime build entry');
  runCommand('node', ['scripts/write-wallet-system-secrets-file.mjs', '--output', runtimeSecrets], {
    cwd: GATEWAY_ROOT,
    env: buildEnvironment({ DEPLOYMENT_LANE: lane.id }),
  });
  deleteRetiredWorkerSecrets(
    lane,
    walletRuntimeWorkerNameFor(regionalGatewayWorkerName(lane, region)),
  );
  runCommand(
    'pnpm',
    [
      'exec',
      'wrangler',
      'deploy',
      WALLET_RUNTIME_BUNDLE,
      '--no-bundle',
      '--config',
      runtimeConfig,
      '--secrets-file',
      runtimeSecrets,
      '--message',
      process.env.DEPLOY_SHA || `runtime-${lane.id}`,
    ],
    { cwd: GATEWAY_ROOT },
  );
}

async function deployGateway(lane) {
  const resources = requireAllocatedWalletRegions(requireProvisionedLane(lane));
  // Every regional Gateway binds all four regional Gateways.
  await reserveWorkerNames(WALLET_REGIONS.map((region) => resources[region].workerName));
  for (const region of WALLET_REGIONS) deployRegionalGateway(lane, region);
}

/* An empty Cloudflare account has none of the lane's Workers. Cloudflare requires
   the target of a service binding to exist before its caller deploys, and the
   service graph has cycles (Router and the roles, Deriver A and Deriver B, Console
   and the regional Gateways and Runtimes). Deriver A, Deriver B and the control
   plane also bind the Router's Durable Object class. This step reserves each
   absent name with an inert Worker, then deploys the real Router when it does not
   own its classes yet. In an account that already runs the lane it changes
   nothing, so the usual deploy order stays the same. */
async function bootstrapAccount(lane) {
  const deployment = requireAllocatedWalletRegions(requireProvisionedLane(lane));
  const gateways = WALLET_REGIONS.map((region) => deployment[region].workerName);
  await reserveWorkerNames([
    lane.resources.signingWorker.workerName,
    lane.resources.deriverA.workerName,
    lane.resources.deriverB.workerName,
    lane.resources.tenantRootControlPlane.workerName,
    lane.console.workerName,
    ...gateways.map(walletRuntimeWorkerNameFor),
    ...gateways,
  ]);
  const routerName = lane.resources.router.workerName;
  const router = await readWorkerSettings(routerName);
  const ownsClasses = router?.bindings?.some(
    (binding) =>
      binding.type === 'durable_object_namespace' &&
      binding.class_name === ROUTER_CREATION_DO_CLASS &&
      (!binding.script_name || binding.script_name === routerName),
  );
  if (ownsClasses) {
    process.stdout.write(`Account bootstrap: ${lane.id} already has its Router\n`);
    return;
  }
  deployMpcRouter(lane);
}

async function reserveWorkerNames(workerNames) {
  for (const workerName of workerNames) {
    if (await readWorkerSettings(workerName)) continue;
    await deployInertWorkerWithRetry(workerName);
  }
}

/* Right after the first upload of a new script, Cloudflare can answer "This Worker
   does not exist" (code 10007) to wrangler's follow-up request. The next attempt
   finds the script. */
async function deployInertWorkerWithRetry(workerName) {
  const attempts = 4;
  for (let attempt = 1; ; attempt += 1) {
    try {
      deployInertWorker(workerName);
      return;
    } catch (error) {
      if (attempt === attempts) throw error;
      process.stdout.write(`Retrying the inert Worker ${workerName} (attempt ${attempt + 1})\n`);
      await new Promise((resolve) => setTimeout(resolve, 5_000));
    }
  }
}

async function readWorkerSettings(workerName) {
  const accountId = requireEnvironmentValue('CLOUDFLARE_ACCOUNT_ID');
  const apiToken = requireEnvironmentValue('CLOUDFLARE_API_TOKEN');
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts/${encodeURIComponent(workerName)}/settings`,
    {
      headers: { authorization: `Bearer ${apiToken}` },
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    },
  );
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Cloudflare read of ${workerName} failed with HTTP ${response.status}`);
  }
  return (await response.json()).result ?? {};
}

function deployInertWorker(workerName) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'seams-inert-worker-'));
  try {
    fs.writeFileSync(
      path.join(directory, 'inert.mjs'),
      'export default { fetch() { return new Response(null, { status: 503 }); } };\n',
    );
    const config = path.join(directory, 'wrangler.toml');
    fs.writeFileSync(
      config,
      [
        `name = ${JSON.stringify(workerName)}`,
        'main = "inert.mjs"',
        `compatibility_date = ${JSON.stringify(GATEWAY_WORKER_COMPATIBILITY_DATE)}`,
        'workers_dev = false',
        '',
      ].join('\n'),
    );
    process.stdout.write(`Installing an inert bootstrap Worker as ${workerName}\n`);
    runCommand(
      'pnpm',
      ['exec', 'wrangler', 'deploy', '--config', config, '--message', 'account bootstrap'],
      { cwd: GATEWAY_ROOT },
    );
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

function deployRegionalGateway(lane, region) {
  const gatewayConfig = gatewayConfigPath(lane.id, region);
  const gatewaySecrets = gatewaySecretsPath(lane.id);
  renderGatewayConfig(lane.id, region, gatewayConfig);
  assertFile(GATEWAY_BUNDLE, 'Gateway build entry');
  runCommand('node', ['scripts/write-wallet-system-secrets-file.mjs', '--output', gatewaySecrets], {
    cwd: GATEWAY_ROOT,
    env: buildEnvironment({ DEPLOYMENT_LANE: lane.id }),
  });
  deleteRetiredWorkerSecrets(lane, regionalGatewayWorkerName(lane, region));
  runCommand(
    'pnpm',
    [
      'exec',
      'wrangler',
      'deploy',
      GATEWAY_BUNDLE,
      '--no-bundle',
      '--config',
      gatewayConfig,
      '--secrets-file',
      gatewaySecrets,
      '--message',
      process.env.DEPLOY_SHA || `runtime-${lane.id}`,
    ],
    { cwd: GATEWAY_ROOT },
  );
}

function regionalGatewayWorkerName(lane, region) {
  return requireAllocatedWalletRegions(requireProvisionedLane(lane))[region].workerName;
}

/*
 * A deploy adds secrets and never deletes one, so the secret of a verifier backend that the lane
 * left stays on the Worker, and the Gateway then stops at start with one backend's setting beside
 * another's (staging-testnet, 2026-11-28). Delete such a secret before the new version deploys.
 */
function deleteRetiredWorkerSecrets(lane, workerName) {
  const retired = retiredGatewaySecretNames(lane);
  if (retired.length === 0) return;
  const present = workerSecretNames(workerName);
  for (const name of retired) {
    if (!present.has(name)) continue;
    process.stdout.write(`Deleting the retired secret ${name} of ${workerName}\n`);
    // With no terminal, Wrangler confirms the delete itself.
    runCommand('pnpm', ['exec', 'wrangler', 'secret', 'delete', name, '--name', workerName], {
      cwd: GATEWAY_ROOT,
    });
  }
}

/** The secret names of a deployed Worker; none for a Worker that does not exist yet. */
function workerSecretNames(workerName) {
  const child = spawnSync(
    'pnpm',
    ['exec', 'wrangler', 'secret', 'list', '--name', workerName, '--format', 'json'],
    {
      cwd: GATEWAY_ROOT,
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  if (child.error) throw child.error;
  if (child.status !== 0) {
    if (/Worker "[^"]+" not found/u.test(child.stderr)) return new Set();
    throw new Error(`wrangler secret list --name ${workerName} failed with status ${child.status}`);
  }
  const listed = JSON.parse(child.stdout);
  if (!Array.isArray(listed)) {
    throw new Error(`wrangler secret list --name ${workerName} is not a list`);
  }
  return new Set(listed.map((secret) => secret.name));
}

function workerDeployArguments(resource, renderedConfigPath) {
  let configPath = renderedConfigPath || routerConfigPath(resource);
  assertFile(configPath, `Wrangler config for ${resource.workerName}`);
  if (resource.placementRegion) {
    const rendered = renderWorkerPlacement(fs.readFileSync(configPath, 'utf8'), resource);
    configPath =
      renderedConfigPath ||
      path.join(path.dirname(configPath), `.wrangler.generated.${resource.workerName}.toml`);
    fs.writeFileSync(configPath, rendered, { mode: 0o600 });
  }
  const args = ['exec', 'wrangler', 'deploy', '--config', configPath];
  if (resource.deploymentEnvironment.kind === 'named') {
    args.push('--env', resource.deploymentEnvironment.name);
  }
  return args;
}

export function renderWorkerPlacement(source, resource) {
  if (!resource.placementRegion) return source;
  const table =
    resource.deploymentEnvironment.kind === 'named'
      ? `env.${resource.deploymentEnvironment.name}.placement`
      : 'placement';
  const header = `[${table}]`;
  const lines = source.split('\n');
  let start = -1;
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].trim() === header) {
      start = index;
      break;
    }
  }
  const placement = `${header}\nregion = ${JSON.stringify(resource.placementRegion)}`;
  if (start < 0) return `${source.trimEnd()}\n\n${placement}\n`;
  let end = start + 1;
  while (end < lines.length && !lines[end].trimStart().startsWith('[')) end += 1;
  lines.splice(start, end - start, placement, '');
  return lines.join('\n');
}

function renderPrivateD1WorkerConfig(lane, resource, component) {
  const deployment = PRIVATE_D1_DEPLOYMENTS[component];
  if (!deployment) throw new Error(`Private D1 deployment is missing for ${component}`);
  const sourcePath = routerConfigPath(resource);
  assertFile(sourcePath, `Wrangler config for ${resource.workerName}`);
  const placeholder = deployment.placeholders[lane.id];
  if (!placeholder) {
    throw new Error(`Private D1 placeholder is missing for ${lane.id}/${component}`);
  }
  const databaseId = requireDatabaseId(
    requireEnvironmentValue(deployment.databaseIdEnvironment),
    deployment.databaseIdEnvironment,
  );
  const source = fs.readFileSync(sourcePath, 'utf8');
  if (!source.includes(`database_id = "${placeholder}"`)) {
    throw new Error(`${sourcePath} is missing the ${lane.id} private D1 placeholder`);
  }
  const rendered = source.replace(
    `database_id = "${placeholder}"`,
    `database_id = "${databaseId}"`,
  );
  const outputPath = path.join(
    path.dirname(sourcePath),
    `.wrangler.generated.${component}.${lane.id}.toml`,
  );
  fs.writeFileSync(outputPath, rendered, { mode: 0o600 });
  return outputPath;
}

function requireDatabaseId(value, name) {
  const normalized = String(value || '').trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(normalized)) {
    throw new Error(`${name} must be a Cloudflare D1 database ID`);
  }
  if (/^0{8}-0{4}-0{4}-0{4}-0{12}$/u.test(normalized)) {
    throw new Error(`${name} must not be all zeroes`);
  }
  return normalized;
}

function migratePrivateD1(resource, configPath, component) {
  const deployment = PRIVATE_D1_DEPLOYMENTS[component];
  const migrationName = {
    'signing-worker': 'signing_worker',
    'deriver-a': 'deriver_a',
    'deriver-b': 'deriver_b',
  }[component];
  const migration = walletServerMigration(migrationName);
  const args = [
    APPLY_WALLET_SYSTEM_MIGRATIONS,
    '--database',
    deployment.binding,
    '--config',
    configPath,
    '--migrations-dir',
    path.join(ROUTER_ROOT, 'migrations', component),
    '--expected-fingerprint',
    migration.fingerprint,
  ];
  if (resource.deploymentEnvironment.kind === 'named') {
    args.push('--environment', resource.deploymentEnvironment.name);
  }
  runCommand('node', args, { cwd: GATEWAY_ROOT });
}

function walletServerMigration(name) {
  const migration = WALLET_SERVER_ARTIFACT_MANIFEST.migrations?.[name];
  if (
    !migration ||
    typeof migration.directory !== 'string' ||
    typeof migration.head !== 'string' ||
    !/^[0-9a-f]{64}$/u.test(migration.fingerprint)
  ) {
    throw new Error(`@seams/host artifact manifest is missing migration set ${name}`);
  }
  return migration;
}

function deployWorkerWithSecrets(lane, component, args, cwd = ROUTER_ROOT) {
  const secrets = {};
  for (const name of componentSecretNames(lane, component)) {
    secrets[name] = requireEnvironmentValue(name);
  }
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'seams-worker-secrets-'));
  const secretsPath = path.join(directory, 'secrets.json');
  try {
    fs.writeFileSync(secretsPath, `${JSON.stringify(secrets)}\n`, { mode: 0o600 });
    runCommand('pnpm', [...args, '--secrets-file', secretsPath], { cwd });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

async function smokeBackend(lane, component) {
  const checks = [];
  const consoleOrigin = lane.console.origin;
  if (component === 'auth-worker') {
    const { origin, accounts } = requireAllocatedAuthWorker(requireProvisionedLane(lane));
    checks.push({
      name: 'Auth Worker JWKS',
      url: new URL('/.well-known/jwks.json', origin).toString(),
      isReady: (response) => isAuthWorkerKeySet(response, accounts),
    });
  } else if (component === 'wallet-system') {
    for (const requestPath of BACKEND_SMOKE_PATHS) {
      checks.push({
        name: requestPath,
        url: new URL(requestPath, lane.gatewayOrigin).toString(),
        isReady: isWalletSystemDeploymentReady,
      });
    }
  } else {
    checks.push({
      name: 'Console /readyz',
      url: new URL('/console/readyz', consoleOrigin).toString(),
    });
    checks.push({
      name: '/console/session CORS preflight',
      url: new URL('/console/session', consoleOrigin).toString(),
      request: {
        method: 'OPTIONS',
        headers: {
          Origin: lane.site.walletSiteOrigin,
          'Access-Control-Request-Method': 'GET',
        },
      },
      isReady: isDashboardConsoleCorsPreflight.bind(null, lane.site.walletSiteOrigin),
    });
  }
  const results = await runReadinessChecks(checks);
  const failed = results.filter(isFailedCheck);
  process.stdout.write(`${JSON.stringify({ results })}\n`);
  if (failed.length > 0) {
    throw new Error(
      `backend smoke failed for ${lane.id}: ${failed.map(formatFailedCheck).join(', ')}`,
    );
  }
}

/* The key set answers at least one public key, and no private part of one. */
export async function isAuthWorkerKeySet(response, accounts) {
  if (response.status !== 200) return false;
  const body = await response.json().catch(() => null);
  const keys = body?.keys;
  if (!Array.isArray(keys) || keys.length === 0) return false;
  if (!keys.every((key) => key && !('d' in key))) return false;
  // The Gateways trust each served key, so a token of this Worker passes there.
  return accounts.kind === 'off' || keys.every((key) => isTrustedTokenKey(accounts, key));
}

function isDashboardConsoleCorsPreflight(dashboardOrigin, response) {
  return (
    response.status === 204 &&
    response.headers.get('Access-Control-Allow-Origin') === dashboardOrigin &&
    response.headers.get('Access-Control-Allow-Credentials') === 'true'
  );
}

function gatewayConfigPath(laneId, region) {
  return path.join(GATEWAY_GENERATED_ROOT, `gateway.${laneId}.${region}.jsonc`);
}

function gatewaySecretsPath(laneId) {
  return path.join(GATEWAY_GENERATED_ROOT, `gateway-secrets.${laneId}.json`);
}

function renderGatewayConfig(laneId, region, outputPath) {
  runCommand(
    'node',
    [RENDER_WALLET_SYSTEM_CONFIG, '--lane', laneId, '--region', region, '--output', outputPath],
    {
      cwd: GATEWAY_ROOT,
    },
  );
}

function renderConsoleConfig(laneId, outputPath) {
  runCommand(
    'node',
    [RENDER_WALLET_SYSTEM_CONFIG, '--lane', laneId, '--worker', 'console', '--output', outputPath],
    { cwd: GATEWAY_ROOT },
  );
}

function renderWalletRuntimeConfig(laneId, region, outputPath) {
  runCommand(
    'node',
    [
      RENDER_WALLET_SYSTEM_CONFIG,
      '--lane',
      laneId,
      '--worker',
      'wallet-runtime',
      '--region',
      region,
      '--output',
      outputPath,
    ],
    { cwd: GATEWAY_ROOT },
  );
}

function requireEnvironmentValues(names, environment = process.env) {
  for (const name of names) requireEnvironmentValue(name, environment);
}

function requireEnvironmentValue(name, environment = process.env) {
  const value = String(environment[name] || '').trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function buildEnvironment(overrides) {
  return { ...process.env, ...overrides };
}

function runCommand(command, args, options = {}) {
  const child = spawnSync(command, args, {
    cwd: options.cwd || REPOSITORY_ROOT,
    env: options.env || process.env,
    encoding: 'utf8',
    stdio: 'inherit',
  });
  if (child.error) throw child.error;
  if (child.status !== 0)
    throw new Error(`${command} ${args.join(' ')} failed with status ${child.status}`);
}

function assertFile(filePath, label) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    throw new Error(`${label} is missing: ${filePath}`);
  }
}

function unique(values) {
  return [...new Set(values)];
}

function formatError(error) {
  return error instanceof Error ? error.message : String(error);
}

function handleFailure(error) {
  process.stderr.write(`${formatError(error)}\n`);
  process.exitCode = 1;
}

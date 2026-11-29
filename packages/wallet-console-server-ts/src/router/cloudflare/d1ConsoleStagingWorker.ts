/// <reference types="@cloudflare/workers-types" />
import { WorkerEntrypoint } from 'cloudflare:workers';
import { syncRegionalProductionAdmission } from '../../tenantDeployment/productionAdmission';
import {
  readConsoleWalletLanes,
  type ConsoleWalletLane,
  type ConsoleWalletLanes,
  type ConsoleWalletNetwork,
} from './consoleWalletLanes';
import { LaneEnvironmentKeys } from '../../walletLanes/environmentKeys';
import type { ConsoleWalletEnvironmentService } from '../../environments/service';
import {
  laneProjectEnvironments,
  lanePublishableKeyAuth,
  laneSecretKeyAuth,
  laneTenantRootActiveLineage,
  laneUsageMeter,
  laneWalletEnvironments,
} from '../../walletLanes/guards';
import { assertNever } from '@seams-internal/console-shared/accountPlatform/boundary';
import {
  readRegionalWalletConfiguration,
  type ConfiguredRegionalWallet,
  type RegionalWalletConfiguration,
  type RegionalWalletEnvironment,
} from './regionalWalletConfiguration';
import { createD1AccountConsoleComposition, isAccountConsoleRequest } from './d1AccountConsole';
import { type CloudflareD1AccountServiceBundle } from '@seams-internal/console-server/router/cloudflare/d1AccountServices';
import { resolveConsoleRouteSurface } from '@seams-internal/console-server/router/consoleRouteSurface';
import type { RevocableConsoleSessionAdapter } from '@seams-internal/console-server/boundary/session';
import { createD1ConsoleSessionRevocationStore } from '@seams-internal/console-server/boundary/sessionRevocations';
import type { ConsoleAccountService } from '@seams-internal/console-server/account/service';
import { handleWalletRegistrationMutation } from '../../walletPlacement/service';
import { createWalletConsoleOpsClient } from '@seams/host/cloud-host';
import { handleRegistrationSetupRequest } from '../../walletPlacement/registrationSetup';
import {
  handleWalletRelocationAdmission,
  WALLET_RELOCATION_ADMISSION_URL,
} from '../../walletPlacement/relocationAdmission';
import { RelocationResourceVerifier } from '../../tenantDeployment/relocationResourceVerification';
import {
  handleWalletRelocationAdvance,
  resumeWalletRelocations,
  runWalletRelocation,
  WALLET_RELOCATION_ADVANCE_URL,
} from '../../walletPlacement/relocationService';
import { WalletRegionalDispatch } from '../../walletPlacement/regionalDispatch';
import { RegionalDeploymentServiceInstaller } from '../../tenantDeployment/regionalAdmissionTransport';
import { GATEWAY_SESSION_PATH, gatewaySessionResponse } from '../../walletPlacement/gatewaySession';
import { createWalletRuntimeOpsClient } from '../../serviceBinding/walletRuntimeOpsClient';
import { RegionalWalletIdentities } from '../../serviceBinding/regionalWalletIdentities';
import { D1WalletHomeDirectory } from '../../walletPlacement/d1';
import { type WalletHome } from '../../walletPlacement/home';
import { recoveryTrustResponse } from '../../tenantRootSecurity/recoveryTrustRoute';
import { createRestoreAccessRoute } from '../../tenantRootSecurity/restoreAccessRoute';
import { withConsoleCors } from '@seams-internal/console-server/router/cloudflare/cors';
import { TenantRootCustodyWorkerRouteV1 } from '../../tenantRootSecurity/custodyWorkerRoute';
import { D1TenantRootActiveLineageResolverV1 } from '../../tenantRootSecurity/activeLineageD1';
import { createTenantRootRestoreWorkerRouteV1 } from '../../tenantRootSecurity/restoreWorkerRoute';
import type { D1DatabaseLike } from '@seams/host/cloud-host';
import { createWalletConsoleRouter } from '../consoleComposition';
import { attachConsoleRouteSurface } from '@seams-internal/console-server/router/consoleRouteSurface';
import { resolveCompleteWalletConsoleRouteSurface } from '../walletConsoleRouteDefinitions';
import { HostedConsoleAuthHandler } from '../hostedConsoleAuth';
import {
  createWalletConsoleOpsHandler,
  handleWalletConsoleTenantRootActiveLineage,
  isWalletConsoleTenantRootActiveLineageRequest,
} from '../../serviceBinding/walletConsoleOpsHandler';
import type { WalletRuntimeServiceBinding } from '@seams/host/cloud-host';
import {
  createWalletControlClientBindings,
  WALLET_CONTROL_AUTH_MARKER_V1,
} from '@seams/host/cloud-host';
import { createWalletConsoleRelayHandler } from '../../serviceBinding/walletConsoleRelay';
import {
  createConsoleRouterApiRouteExtensions,
  DEFAULT_SIGNED_DELEGATE_ROUTE,
} from '../routeExtensions';
import { DEFAULT_SPONSORED_EVM_CALL_ROUTE } from '../../sponsorship/evmRoutes';
import {
  resolveSponsoredEvmCallConfigFromWorkerEnv,
  resolveSponsoredEvmWorkerExecutionAdapter,
} from '../../sponsorship/evmWorkerExecutionAdapter';
import { resolveSponsoredExecutionPricingFromEnv } from '../../sponsorship/pricing';
import {
  createWalletProjectEnvironmentResolver,
  walletProjectEnvironment,
} from '../projectEnvironmentAdapter';
import {
  createRouterApiWalletRegistrationProjectionAdapter,
  createRouterApiKeyAuthAdapter,
  createRouterApiPublishableKeyAuthAdapter,
} from '@seams-internal/wallet-console-server/router/routerApiKeyAuth';
import {
  createConsoleProviderIdentity,
  type ConsoleGithubOAuthConfig,
} from '@seams-internal/console-server/boundary/providerIdentity';
import {
  consoleCoreServicesFromBundle,
  createCloudflareD1ConsoleOnlyServiceBundle,
  resumeCloudflareD1AccountServices,
  createConsoleWebhookSecretCipherFromEnv,
  walletConsoleServicesFromBundle,
} from './d1ConsoleServices';
import type {
  CfExecutionContext,
  CfScheduledEvent,
  FetchHandler,
  ScheduledHandler,
} from '@seams/host/cloud-host';
import {
  createConsoleSessionAuthAdapter,
  createHmacSessionAdapterFromEnv,
  type CloudflareD1StagingSessionEnv,
} from './d1StagingSession';
import {
  readEnvironmentString as readEnvString,
  requireEnvironmentString as requireEnvString,
} from '@seams/host/cloud-host';
import { createStripeBillingProviderAdaptersFromEnv } from '@seams-internal/console-server/billing/stripeProvider';
import {
  createCloudflareCron,
  resolveCloudflareConsoleEmailDispatchCronOptions,
  createConsoleEmailInvitationSecretCipherFromEnv,
  type TenantRootRefreshResumptionRunner,
} from './cron';
import type { RouterApiCloudflareConsoleWorkerEnv } from './cloudflareConsole.types';
import { createD1TenantRootCreationGrantServiceV1 } from '../../tenantRootCreation/d1';
import { createCheckoutConsoleRoute } from '../../checkout/consoleRoute';
import { checkoutOperatorClient, type CheckoutOperatorEnv } from '../../checkout/operatorClient';
import { createD1TenantRootStepUpStoreV1 } from '../../tenantRootSecurity/stepUpStore';
import { createD1ConsoleStepUpCredentialStoreV1 } from '../../tenantRootSecurity/stepUpCredentialStore';
import { createConsoleStepUpRouteV1 } from '../../tenantRootSecurity/stepUpRoute';
import { createConsoleWebAuthnPortV1 } from '../../tenantRootSecurity/stepUpWebAuthnAdapter';
import {
  createD1TenantRootOperationResumptionStoreV1,
  createD1TenantRootOperationStoreV1,
} from '../../tenantRootSecurity/d1';
import { createTenantRootSecurityStateReaderV1 } from '../../tenantRootSecurity/stateReader';
import { createConsoleTenantRootAuditWriterV1 } from '../../tenantRootSecurity/auditWriter';
import {
  createD1TenantRootScheduledActiveGrantReaderV1,
  createTenantRootScheduledRotationIntentV1,
} from '../../tenantRootSecurity/scheduledIntent';
import { createTenantRootSecurityConsoleRouteV1 } from '../../tenantRootSecurity/consoleRoute';
import {
  createTenantRootCreationConsoleRouteV1,
  createTenantRootRefreshConsoleRouteV1,
  dispatchTenantRootRefreshOperationV1,
  type TenantRootCreationConsoleRouteDependenciesV1,
} from '../../tenantRootCreation/consoleRoute';
import {
  createD1TenantDeploymentBindingReaderV1,
  createD1TenantDeploymentServiceV1,
  createD1TenantDeploymentSetupAdmissionReaderV1,
  resolveD1RegistrationSetupBinding,
} from '../../tenantDeployment/d1';
import { createTenantDeploymentInternalBindingHandlerV1 } from '../../tenantDeployment/runtimeBinding';
import {
  combineTenantDeploymentRuntimeInspectorsV1,
  createTenantDeploymentRuntimeInspectionClientV1,
} from '../../tenantDeployment/runtimeInspection';
import { createProductionTenantDeploymentReadinessAdapterV1 } from '../../tenantDeployment/productionReadiness';
import { createTenantDeploymentReadinessServiceV1 } from '../../tenantDeployment/readiness';
import {
  createGatewayTenantDeploymentRegistrationCanaryV1,
  createTenantDeploymentProvisionerV1,
  parseTenantDeploymentBrowserCredentialV1,
  type TenantDeploymentBrowserCredentialProvisioningV1,
} from '../../tenantDeployment/provisioning';
import {
  createTenantDeploymentAutomationRouteV1,
  isTenantDeploymentAutomationRequestV1,
} from '../../tenantDeployment/automationRoute';
import { createTenantD1ResourceVerifierV1 } from '../../tenantDeployment/resourceChallenge';

import { TenantDeploymentD1ResourceIdentityV1 } from '../../tenantDeployment/deploymentResource';
import {
  parseTenantRuntimeWriterV1,
  type TenantRuntimeWriterV1,
} from '../../tenantDeployment/resourceVerification';
import { isTenantDeploymentStoreError } from '../../tenantDeployment/service';
import {
  handleWalletHomeServiceRequest,
  isWalletHomeServiceRequest,
} from '../../walletPlacement/service';

interface CloudflareD1ConsoleStagingEnv
  extends
    CloudflareD1StagingSessionEnv,
    RouterApiCloudflareConsoleWorkerEnv,
    RegionalWalletEnvironment,
    CheckoutOperatorEnv {
  readonly CONSOLE_DB: D1DatabaseLike;
  readonly CLOUDFLARE_API_TOKEN?: string;
  readonly WALLET_RUNTIME: WalletRuntimeServiceBinding;
  readonly TENANT_ROOT_RESTORE_DESTINATION_JSON?: string;
  readonly TENANT_ROOT_RESTORE_ACCESS_JSON?: string;
  readonly TENANT_ROOT_RECOVERY_CERTIFICATES_JSON?: string;
  readonly TENANT_ROOT_GRANT_AUTHORITY_SIGNING_KEY_ID?: string;
  readonly TENANT_ROOT_GRANT_AUTHORITY_SIGNING_SEED?: string;
  readonly SEAMS_TENANT_STORAGE_NAMESPACE?: string;
  readonly SEAMS_TENANT_DEPLOYMENT_LANE: string;
  readonly SEAMS_WALLET_SERVICE_DEPLOYMENT_ID?: string;
  readonly SEAMS_TENANT_BROWSER_CREDENTIAL_JSON?: string;
  readonly SEAMS_CONSOLE_WALLET_LANES_JSON?: string;
  readonly WALLET_BALANCE_NEAR_RPC_URL?: string;
  // Console step-up relying party. The id and origin are required wherever the
  // refresh route is mounted, because without them no step-up can be obtained
  // and rotation is unreachable.
  readonly CONSOLE_STEP_UP_RP_ID?: string;
  readonly CONSOLE_STEP_UP_RP_NAME?: string;
  readonly CONSOLE_STEP_UP_ORIGIN?: string;
  readonly CONSOLE_BASE_URL?: string;
  readonly CONSOLE_SESSION_HMAC_SECRET?: string;
  readonly CONSOLE_SESSION_COOKIE_NAME?: string;
  readonly CONSOLE_SESSION_ISSUER?: string;
  readonly CONSOLE_SESSION_AUDIENCE?: string;
  readonly CONSOLE_PLATFORM_SUPPORT_EMAILS?: string;
  readonly STRIPE_API_SK?: string;
  readonly STRIPE_WEBHOOK_SECRET?: string;
  readonly STRIPE_API_BASE_URL?: string;
  readonly STRIPE_API_TIMEOUT_MS?: string;
  readonly GOOGLE_OIDC_CLIENT_ID?: string;
  readonly GITHUB_OAUTH_CLIENT_ID?: string;
  readonly GITHUB_OAUTH_CLIENT_SECRET?: string;
  readonly GITHUB_OAUTH_CALLBACK_URL?: string;
  readonly CONSOLE_CORS_ORIGINS?: string;
  readonly SPONSORED_EVM_EXECUTORS_JSON?: string;
  readonly SPONSORED_EXECUTION_REAL_PRICING_JSON?: string;
  readonly SPONSORED_EXECUTION_STATIC_PRICING_JSON?: string;
}

function regionalReadinessInspector(
  namespace: string,
  home: WalletHome,
  runtime: WalletRuntimeServiceBinding,
) {
  const resource = TenantDeploymentD1ResourceIdentityV1.parse({
    namespace,
    accountId: home.accountId,
    databaseId: home.databaseId,
  });
  return createTenantDeploymentRuntimeInspectionClientV1(runtime, resource);
}

function consoleGithubOAuthConfig(
  env: CloudflareD1ConsoleStagingEnv,
  request: Request,
): ConsoleGithubOAuthConfig | undefined {
  const clientId = readEnvString(env, 'GITHUB_OAUTH_CLIENT_ID');
  const clientSecret = readEnvString(env, 'GITHUB_OAUTH_CLIENT_SECRET');
  const callbackUrl = readEnvString(env, 'GITHUB_OAUTH_CALLBACK_URL');
  if (!clientId || !clientSecret || !callbackUrl) return undefined;
  const requestOrigin = request.headers.get('Origin') || new URL(request.url).origin;
  if (!consoleCorsOrigins(env).includes(requestOrigin))
    return { clientId, clientSecret, callbackUrl };
  const callback = new URL(callbackUrl);
  return {
    clientId,
    clientSecret,
    callbackUrl: new URL(`${callback.pathname}${callback.search}`, requestOrigin).href,
  };
}

function consoleCorsOrigins(env: CloudflareD1ConsoleStagingEnv): string[] {
  return String(env.CONSOLE_CORS_ORIGINS || '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

type ConsoleReadyRow = {
  readonly table_count?: unknown;
};

const CONSOLE_STAGING_READY_TABLES = Object.freeze([
  'organizations',
  'projects',
  'environments',
  'organization_memberships',
  'organization_admin_permissions',
  'organization_invitations',
  'project_member_access',
  'organization_owner_events',
  'billing_accounts',
  'organization_billing_accounts',
  'project_billing_bindings',
  'platform_service_instances',
  'platform_provision_operations',
  'platform_provision_receipts',
  'wallet_service_bindings',
  'billing_funds_reservations',
  'billing_funds_transition_checks',
  'billing_funds_terminal_receipts',
  'billing_execution_charges',
  'billing_reservation_history',
  'billing_usage_events',
  'billing_usage_receipts',
  'billing_price_definitions',
  'billing_wallet_execution_quotes',
  'wallet_monthly_usage_outbox',
  'billing_stripe_post_processing_outbox',
  'sponsorship_pricing_rules',
  'sponsored_call_records',
  'runtime_snapshot_outbox',
  'console_email_outbox',
  'console_email_deliveries',
  'platform_provider_identities',
  'platform_service_principals',
  'platform_instance_access',
  'platform_service_invitation_grants',
  'platform_automation_grants',
  'tenant_root_creation_grants',
  'tenant_deployment_bindings',
  'active_tenant_deployment_bindings',
  'tenant_deployment_cutovers',
  'tenant_deployment_activations',
]);

type RegionalTenantDeployment =
  | { readonly kind: 'unconfigured'; readonly route?: never; readonly readyCheck?: never }
  | {
      readonly kind: 'configured';
      readonly route: ReturnType<typeof createTenantDeploymentAutomationRouteV1>;
      readonly readyCheck: () => Promise<void>;
    };

function createRegionalTenantDeployment(
  regional: RegionalWalletConfiguration,
  input: {
    readonly namespace: string;
    readonly deploymentLane: string;
    readonly browserCredential: TenantDeploymentBrowserCredentialProvisioningV1;
    readonly database: D1DatabaseLike;
    readonly bundle: Awaited<ReturnType<typeof createCloudflareD1ConsoleOnlyServiceBundle>>;
    readonly walletEnvironments: ConsoleWalletEnvironmentService;
    readonly tenantRootState: ReturnType<typeof createTenantRootSecurityStateReaderV1>;
    readonly tenantRootCreationDependencies: TenantRootCreationConsoleRouteDependenciesV1;
  },
): RegionalTenantDeployment {
  switch (regional.kind) {
    case 'unconfigured':
      return { kind: 'unconfigured' };
    case 'configured':
      break;
    default:
      return assertNever(regional);
  }
  const {
    namespace,
    deploymentLane,
    database,
    bundle,
    walletEnvironments,
    tenantRootState,
    tenantRootCreationDependencies,
  } = input;
  const tenantDeploymentBindings = createD1TenantDeploymentBindingReaderV1({
    database,
  });
  const tenantDeploymentReadinessAdapter = createProductionTenantDeploymentReadinessAdapterV1({
    namespace,
    deploymentLane,
    walletEnvironments,
    apiKeys: bundle.apiKeys,
    policies: bundle.policies,
    runtimeSnapshots: bundle.runtimeSnapshots,
    tenantRootState,
    bindings: tenantDeploymentBindings,
    walletRuntime: combineTenantDeploymentRuntimeInspectorsV1([
      regionalReadinessInspector(namespace, regional.catalog.select('US'), regional.runtimes.US),
      regionalReadinessInspector(
        namespace,
        regional.catalog.select('WEUR'),
        regional.runtimes.WEUR,
      ),
      regionalReadinessInspector(
        namespace,
        regional.catalog.select('APAC'),
        regional.runtimes.APAC,
      ),
      regionalReadinessInspector(namespace, regional.catalog.select('OC'), regional.runtimes.OC),
    ]),
  });
  const tenantDeploymentReadiness = createTenantDeploymentReadinessServiceV1({
    inspector: tenantDeploymentReadinessAdapter,
  });
  const tenantDeploymentStore = createD1TenantDeploymentServiceV1({
    database,
  });
  const tenantDeploymentProvisioner = createTenantDeploymentProvisionerV1({
    namespace,
    resources: regional.catalog.deploymentResources(),
    deploymentLane,
    surfaces: regional.surfaces,
    walletEnvironments,
    apiKeys: bundle.apiKeys,
    audit: bundle.audit,
    tenantRootCreation: tenantRootCreationDependencies,
    tenantRootState,
    candidates: tenantDeploymentReadinessAdapter,
    readiness: tenantDeploymentReadiness,
    store: tenantDeploymentStore,
    regionalAdmission: new RegionalDeploymentServiceInstaller(regional.catalog, regional.runtimes),
    canary: createGatewayTenantDeploymentRegistrationCanaryV1(),
    browserCredential: input.browserCredential,
  });
  const resourceVerifier = relocationRuntimeVerifier(regional, namespace, deploymentLane);

  const tenantDeploymentAutomationRoute = createTenantDeploymentAutomationRouteV1({
    deploymentLane,
    provisioner: tenantDeploymentProvisioner,
    resourceVerifier,
  });
  return {
    kind: 'configured',
    route: tenantDeploymentAutomationRoute,
    readyCheck: checkActiveTenantDeployment.bind(
      null,
      tenantDeploymentBindings,
      deploymentLane,
      tenantDeploymentReadinessAdapter,
    ),
  };
}

async function checkActiveTenantDeployment(
  bindings: ReturnType<typeof createD1TenantDeploymentBindingReaderV1>,
  deploymentLane: string,
  readiness: ReturnType<typeof createProductionTenantDeploymentReadinessAdapterV1>,
): Promise<void> {
  const active = await bindings.resolveActiveBinding(deploymentLane);
  if (active) await readiness.inspect(active);
}

function consoleWalletIdentityReader(
  regional: RegionalWalletConfiguration,
  namespace: string,
  database: D1DatabaseLike,
  runtime: ReturnType<typeof createWalletRuntimeOpsClient>,
): ReturnType<typeof createWalletRuntimeOpsClient>['getWalletIdentities'] {
  switch (regional.kind) {
    case 'unconfigured':
      return runtime.getWalletIdentities.bind(runtime);
    case 'configured': {
      const identities = new RegionalWalletIdentities(
        namespace,
        new D1WalletHomeDirectory(database, regional.catalog),
        regional.runtimes,
      );
      return identities.read.bind(identities);
    }
    default:
      return assertNever(regional);
  }
}

function regionalGatewayDispatch(regional: ConfiguredRegionalWallet): WalletRegionalDispatch {
  return new WalletRegionalDispatch({
    WALLET_GATEWAY_US: regional.gateways.US,
    WALLET_GATEWAY_WEUR: regional.gateways.WEUR,
    WALLET_GATEWAY_APAC: regional.gateways.APAC,
    WALLET_GATEWAY_OC: regional.gateways.OC,
  });
}

function regionalWalletUnavailable(): Response {
  return Response.json(
    { ok: false, code: 'regional_wallet_unconfigured' },
    { status: 503, headers: { 'Cache-Control': 'no-store' } },
  );
}

async function createConsoleHandler(
  env: CloudflareD1ConsoleStagingEnv,
  ctx: CfExecutionContext,
  request: Request,
  regional: RegionalWalletConfiguration,
  environmentKeys: LaneEnvironmentKeys,
): Promise<FetchHandler> {
  const namespace = requireEnvString(env, 'SEAMS_TENANT_STORAGE_NAMESPACE');
  const deploymentLane = requireEnvString(env, 'SEAMS_TENANT_DEPLOYMENT_LANE');
  const walletServiceDeploymentId = requireEnvString(env, 'SEAMS_WALLET_SERVICE_DEPLOYMENT_ID');
  const walletRuntime = createWalletRuntimeOpsClient(env.WALLET_RUNTIME);
  const resolveWalletIdentities = consoleWalletIdentityReader(
    regional,
    namespace,
    env.CONSOLE_DB,
    walletRuntime,
  );
  const walletControl = createWalletControlClientBindings(env.WALLET_RUNTIME);
  const invitationSecretCipher = createConsoleEmailInvitationSecretCipherFromEnv(env);
  const sponsoredEvmCallConfig = await resolveSponsoredEvmCallConfigFromWorkerEnv(env);
  const bundle = await createCloudflareD1ConsoleOnlyServiceBundle({
    bindings: {
      consoleDatabase: env.CONSOLE_DB,
    },
    route: {
      namespace,
      deploymentId: walletServiceDeploymentId,
    },
    adapters: {
      ensureSchema: false,
      billingProviders: createStripeBillingProviderAdaptersFromEnv(env),
      billingEmailConsoleBaseUrl: requireEnvString(env, 'CONSOLE_BASE_URL'),
      organizationEmail: {
        invitationSecretCipher,
        consoleBaseUrl: requireEnvString(env, 'CONSOLE_BASE_URL'),
      },
      sponsoredEvmCallConfig,
      resolveSponsoredEvmExecutionAdapter: resolveSponsoredEvmWorkerExecutionAdapter,
      sponsorshipPricing: resolveSponsoredExecutionPricingFromEnv(env),
      webhookSecretCipher: createConsoleWebhookSecretCipherFromEnv(env),
      walletBalanceReader: {
        resolveWalletIdentities,
        ...(readEnvString(env, 'WALLET_BALANCE_NEAR_RPC_URL')
          ? { nearRpcUrl: readEnvString(env, 'WALLET_BALANCE_NEAR_RPC_URL') }
          : {}),
      },
    },
  });
  /* The Wallet routes of this lane see only its environments (Refactor 261). The dashboard's
     environment list and edits keep the full service: they act on every network of a
     project. */
  const walletEnvironments = laneWalletEnvironments(bundle.walletEnvironments, environmentKeys);
  const apiKeyAuth = laneSecretKeyAuth(
    createRouterApiKeyAuthAdapter(bundle.apiKeys),
    environmentKeys,
  );
  const publishableKeyAuth = lanePublishableKeyAuth(
    createRouterApiPublishableKeyAuthAdapter(bundle.apiKeys, ctx.waitUntil.bind(ctx)),
    environmentKeys,
  );
  const session = createHmacSessionAdapterFromEnv({
    env,
    secretName: 'CONSOLE_SESSION_HMAC_SECRET',
    revocations: createD1ConsoleSessionRevocationStore({ database: env.CONSOLE_DB, namespace }),
    cookieName: readEnvString(env, 'CONSOLE_SESSION_COOKIE_NAME'),
    issuer: readEnvString(env, 'CONSOLE_SESSION_ISSUER'),
    audience: readEnvString(env, 'CONSOLE_SESSION_AUDIENCE'),
  });
  const auth = createConsoleSessionAuthAdapter({
    session,
    organizationAccess: bundle.organizationAccess,
    platformSupportEmails: readEnvString(env, 'CONSOLE_PLATFORM_SUPPORT_EMAILS'),
  });
  const relayHandler = createWalletConsoleRelayHandler(
    createConsoleRouterApiRouteExtensions({
      apiKeyAuth,
      wallets: bundle.wallets,
      signedDelegate: {
        route: DEFAULT_SIGNED_DELEGATE_ROUTE,
        authService: walletRuntime,
        billing: bundle.billing,
        ledger: bundle.sponsoredCalls,
        runtimeSnapshots: bundle.runtimeSnapshots,
        publishableKeyAuth,
        observabilityIngestion: bundle.observabilityIngestion,
        executionFunds: bundle.executionFunds,
        pricing: bundle.sponsorshipPricing,
        spendCaps: bundle.spendCaps,
        webhooks: bundle.webhooks,
      },
      ...(sponsoredEvmCallConfig
        ? {
            sponsoredEvmCall: {
              route: DEFAULT_SPONSORED_EVM_CALL_ROUTE,
              publishableKeyAuth,
              billing: bundle.billing,
              ledger: bundle.sponsoredCalls,
              runtimeSnapshots: bundle.runtimeSnapshots,
              config: sponsoredEvmCallConfig,
              resolveExecutionAdapter: resolveSponsoredEvmWorkerExecutionAdapter,
              observabilityIngestion: bundle.observabilityIngestion,
              executionFunds: bundle.executionFunds,
              pricing: bundle.sponsorshipPricing,
              spendCaps: bundle.spendCaps,
              webhooks: bundle.webhooks,
            },
          }
        : {}),
    }),
  );
  const tenantRootGrants = createD1TenantRootCreationGrantServiceV1({
    database: env.CONSOLE_DB,
    namespace,
  });
  const tenantRootRestoreRoute = await createTenantRootRestoreWorkerRouteV1({
    destinationJson: env.TENANT_ROOT_RESTORE_DESTINATION_JSON,
    database: env.CONSOLE_DB,
    namespace: namespace,
    router: walletControl.router,
    internalServiceAuthSecret: WALLET_CONTROL_AUTH_MARKER_V1,
    grantKeyId: requireEnvString(env, 'TENANT_ROOT_GRANT_AUTHORITY_SIGNING_KEY_ID'),
    grantSigningSeedB64u: requireEnvString(env, 'TENANT_ROOT_GRANT_AUTHORITY_SIGNING_SEED'),
    audit: createConsoleTenantRootAuditWriterV1({ audit: bundle.audit, actorType: 'USER' }),
  });
  const tenantRootCreationDependencies: TenantRootCreationConsoleRouteDependenciesV1 = {
    auth,
    walletEnvironments,
    grants: tenantRootGrants,
    router: {
      fetch: (input, init) => walletControl.router.fetch(new Request(input, init)),
    },
    internalServiceAuthSecret: WALLET_CONTROL_AUTH_MARKER_V1,
    grantAuthorityKeyId: requireEnvString(env, 'TENANT_ROOT_GRANT_AUTHORITY_SIGNING_KEY_ID'),
    grantAuthoritySigningSeedB64u: requireEnvString(
      env,
      'TENANT_ROOT_GRANT_AUTHORITY_SIGNING_SEED',
    ),
  };
  const tenantRootCreationRoute = createTenantRootCreationConsoleRouteV1(
    tenantRootCreationDependencies,
  );
  const tenantRootStepUp = createD1TenantRootStepUpStoreV1({
    database: env.CONSOLE_DB,
    namespace,
  });
  // Mounted with the refresh route, never without it: the refresh route now
  // refuses without fresh step-up, and this is the only way to obtain it.
  const consoleStepUpRoute = createConsoleStepUpRouteV1({
    auth,
    session,
    credentials: createD1ConsoleStepUpCredentialStoreV1({
      database: env.CONSOLE_DB,
      namespace,
    }),
    stepUp: tenantRootStepUp,
    webAuthn: createConsoleWebAuthnPortV1({
      rpId: requireEnvString(env, 'CONSOLE_STEP_UP_RP_ID'),
      rpName: readEnvString(env, 'CONSOLE_STEP_UP_RP_NAME') || 'Seams Console',
      expectedOrigin: requireEnvString(env, 'CONSOLE_STEP_UP_ORIGIN'),
    }),
  });
  const tenantRootState = createTenantRootSecurityStateReaderV1({
    activeRoots: new D1TenantRootActiveLineageResolverV1(env.CONSOLE_DB, namespace),
    router: walletControl.router,
    internalServiceAuthSecret: WALLET_CONTROL_AUTH_MARKER_V1,
  });
  const tenantRootCustody = new TenantRootCustodyWorkerRouteV1({
    auth,
    walletEnvironments,
    stepUp: tenantRootStepUp,
    database: env.CONSOLE_DB,
    namespace: namespace,
    state: tenantRootState,
    organizationAccess: bundle.organizationAccess,
    audit: createConsoleTenantRootAuditWriterV1({ audit: bundle.audit, actorType: 'USER' }),
    internalServiceAuthSecret: WALLET_CONTROL_AUTH_MARKER_V1,
    certificatesJson: env.TENANT_ROOT_RECOVERY_CERTIFICATES_JSON,
    controlPlane: walletControl.controlPlane,
    deriverA: walletControl.deriverA,
    deriverB: walletControl.deriverB,
  });
  // Reads only: rotation is the refresh route below, and polling reads the
  // durable operation that route wrote.
  const restoreAccessRoute = await createRestoreAccessRoute(
    {
      audit: bundle.audit,
      database: env.CONSOLE_DB,
      namespace: namespace,
      isOwner: tenantRootCustody.isOrganizationOwner.bind(tenantRootCustody),
      auth,
      walletEnvironments,
      stepUp: tenantRootStepUp,
    },
    env.TENANT_ROOT_RESTORE_ACCESS_JSON,
  );
  const tenantRootSecurityReadRoute = createTenantRootSecurityConsoleRouteV1({
    auth,
    walletEnvironments,
    stepUp: tenantRootStepUp,
    state: tenantRootCustody,
    operations: (scope) =>
      createD1TenantRootOperationStoreV1({
        database: env.CONSOLE_DB,
        namespace,
        ...scope,
      }),
  });
  const tenantRootRefreshRoute = createTenantRootRefreshConsoleRouteV1({
    audit: createConsoleTenantRootAuditWriterV1({ audit: bundle.audit, actorType: 'USER' }),
    operations: (scope) =>
      createD1TenantRootOperationStoreV1({
        database: env.CONSOLE_DB,
        namespace: namespace,
        ...scope,
      }),
    auth,
    walletEnvironments,
    state: tenantRootCustody,
    router: {
      fetch: (input, init) => walletControl.router.fetch(new Request(input, init)),
    },
    internalServiceAuthSecret: WALLET_CONTROL_AUTH_MARKER_V1,
    stepUp: tenantRootStepUp,
  });
  const tenantDeployment = createRegionalTenantDeployment(regional, {
    namespace,
    deploymentLane,
    browserCredential: parseTenantDeploymentBrowserCredentialV1(
      requireEnvString(env, 'SEAMS_TENANT_BROWSER_CREDENTIAL_JSON'),
    ),
    database: env.CONSOLE_DB,
    bundle,
    walletEnvironments,
    tenantRootState,
    tenantRootCreationDependencies,
  });
  // Private service-binding target: the declared Wallet Console
  // operations, served ahead of the console router.
  const opsHandler = createWalletConsoleOpsHandler({
    apiKeyAuth,
    publishableKeyAuth,
    usageMeter: laneUsageMeter(
      createRouterApiWalletRegistrationProjectionAdapter({
        walletEnvironments,
        wallets: bundle.wallets,
      }),
      environmentKeys,
    ),
    projectEnvironments: laneProjectEnvironments(
      createWalletProjectEnvironmentResolver({
        database: env.CONSOLE_DB,
        namespace,
        deploymentId: walletServiceDeploymentId,
      }),
      environmentKeys,
    ),
    tenantRootActiveLineage: laneTenantRootActiveLineage(
      new D1TenantRootActiveLineageResolverV1(env.CONSOLE_DB, namespace),
      environmentKeys,
    ),
  });
  const checkoutRoute = createCheckoutConsoleRoute({
    auth,
    walletEnvironments,
    stepUp: tenantRootStepUp,
    audit: bundle.audit,
    checkout: checkoutOperatorClient(env),
  });
  const routerWithOps: FetchHandler = async (request, workerEnv, ctx) => {
    const trustResponse = await recoveryTrustResponse(
      { kind: 'wallet-runtime', binding: env.WALLET_RUNTIME },
      requireEnvString(env, 'CONSOLE_STEP_UP_ORIGIN'),
      request,
    );
    if (trustResponse) return trustResponse;
    const accessResponse = await restoreAccessRoute(request);
    if (accessResponse) return accessResponse;
    const opsResponse = await opsHandler(request);
    if (opsResponse) return opsResponse;
    const tenantRootCustodyResponse = await tenantRootCustody.fetch(request);
    if (tenantRootCustodyResponse) return tenantRootCustodyResponse;
    const tenantRootRestoreResponse = await tenantRootRestoreRoute(request);
    if (tenantRootRestoreResponse) return tenantRootRestoreResponse;
    const tenantRootCreationResponse = await tenantRootCreationRoute(request);
    if (tenantRootCreationResponse) return tenantRootCreationResponse;
    const tenantRootRefreshResponse = await tenantRootRefreshRoute(request);
    if (tenantRootRefreshResponse) return tenantRootRefreshResponse;
    const consoleStepUpResponse = await consoleStepUpRoute(request);
    if (consoleStepUpResponse) return consoleStepUpResponse;
    const tenantRootSecurityReadResponse = await tenantRootSecurityReadRoute(request);
    if (tenantRootSecurityReadResponse) return tenantRootSecurityReadResponse;
    const checkoutResponse = await checkoutRoute(request);
    if (checkoutResponse) return checkoutResponse;
    if (tenantDeployment.kind === 'configured') {
      const tenantDeploymentResponse = await tenantDeployment.route(request);
      if (tenantDeploymentResponse) return tenantDeploymentResponse;
    } else if (isTenantDeploymentAutomationRequestV1(request)) {
      return regionalWalletUnavailable();
    }
    const relayResponse = await relayHandler(request, ctx);
    if (relayResponse) return relayResponse;
    const router = createWalletConsoleRouter({
      corsOrigins: consoleCorsOrigins(env),
      core: consoleCoreServicesFromBundle(bundle),
      walletConsole: walletConsoleServicesFromBundle(bundle),
      walletProvisioning: bundle.walletProvisioning,
      auth,
      stepUp: tenantRootStepUp,
      session,
      readyCheck: async () => {
        await createConsoleReadyCheck(env)();
        if (tenantDeployment.kind === 'configured') await tenantDeployment.readyCheck();
      },
      billingStripeWebhookSigningSecret: requireEnvString(env, 'STRIPE_WEBHOOK_SECRET'),
    });
    return await router(request, workerEnv, ctx);
  };
  return attachConsoleRouteSurface(
    createHostedConsoleAuthentication(env, routerWithOps, bundle, session, request),
    resolveCompleteWalletConsoleRouteSurface(),
  );
}

function createHostedConsoleAuthentication(
  env: CloudflareD1ConsoleStagingEnv,
  handler: FetchHandler,
  services: {
    readonly account: ConsoleAccountService;
    readonly audit: CloudflareD1AccountServiceBundle['audit'];
    readonly organizationAccess: CloudflareD1AccountServiceBundle['organizationAccess'];
    readonly serviceAccess: CloudflareD1AccountServiceBundle['serviceAccess'];
  },
  session: RevocableConsoleSessionAdapter,
  request: Request,
): FetchHandler {
  const googleOidcClientId = readEnvString(env, 'GOOGLE_OIDC_CLIENT_ID');
  const githubOAuth = consoleGithubOAuthConfig(env, request);
  const authHandler = new HostedConsoleAuthHandler({
    handler,
    audit: services.audit,
    recordVerifiedGoogleIdentity: services.serviceAccess.recordVerifiedGoogleIdentity.bind(
      services.serviceAccess,
    ),
    identity: createConsoleProviderIdentity({
      googleOidcClientId,
      githubOAuth,
    }),
    providers: {
      google: googleOidcClientId
        ? { configured: true, clientId: googleOidcClientId }
        : { configured: false },
      github: githubOAuth
        ? {
            configured: true,
            clientId: githubOAuth.clientId,
            callbackUrl: githubOAuth.callbackUrl,
          }
        : { configured: false },
    },
    session,
    account: services.account,
    organizationAccess: services.organizationAccess,
    corsOrigins: consoleCorsOrigins(env),
  });
  return authHandler.fetch.bind(authHandler);
}

async function createAccountHandler(
  request: Request,
  env: CloudflareD1ConsoleStagingEnv,
  ctx: CfExecutionContext,
): Promise<FetchHandler> {
  const namespace = requireEnvString(env, 'SEAMS_TENANT_STORAGE_NAMESPACE');
  const session = createHmacSessionAdapterFromEnv({
    env,
    secretName: 'CONSOLE_SESSION_HMAC_SECRET',
    revocations: createD1ConsoleSessionRevocationStore({ database: env.CONSOLE_DB, namespace }),
    cookieName: readEnvString(env, 'CONSOLE_SESSION_COOKIE_NAME'),
    issuer: readEnvString(env, 'CONSOLE_SESSION_ISSUER'),
    audience: readEnvString(env, 'CONSOLE_SESSION_AUDIENCE'),
  });
  const composition = await createD1AccountConsoleComposition(request, {
    database: env.CONSOLE_DB,
    namespace,
    ensureSchema: false,
    session,
    organizationEmail: {
      invitationSecretCipher: createConsoleEmailInvitationSecretCipherFromEnv(env),
      consoleBaseUrl: requireEnvString(env, 'CONSOLE_BASE_URL'),
    },
    billingProviders: createStripeBillingProviderAdaptersFromEnv(env),
    billingEmailConsoleBaseUrl: requireEnvString(env, 'CONSOLE_BASE_URL'),
    platformSupportEmails: readEnvString(env, 'CONSOLE_PLATFORM_SUPPORT_EMAILS'),
    walletDeploymentId: readEnvString(env, 'SEAMS_WALLET_SERVICE_DEPLOYMENT_ID') ?? null,
    webhookSecretCipher: isBillingRequest(request)
      ? (createConsoleWebhookSecretCipherFromEnv(env) ?? null)
      : null,
    billingStripeWebhookSigningSecret: readEnvString(env, 'STRIPE_WEBHOOK_SECRET') ?? null,
    corsOrigins: consoleCorsOrigins(env),
    waitUntil: ctx.waitUntil.bind(ctx),
    readyCheck: assertD1Tables.bind(null, {
      database: env.CONSOLE_DB,
      label: 'CONSOLE_DB',
      tables: ['organizations', 'projects', 'organization_memberships'],
    }),
  });
  return attachConsoleRouteSurface(
    createHostedConsoleAuthentication(
      env,
      composition.handler,
      composition.services,
      session,
      request,
    ),
    resolveConsoleRouteSurface(),
  );
}

function isBillingRequest(request: Request): boolean {
  const pathname = new URL(request.url).pathname;
  return (
    pathname.startsWith('/console/billing/') || pathname.startsWith('/console/platform/billing/')
  );
}

function consoleHandler(
  env: CloudflareD1ConsoleStagingEnv,
  ctx: CfExecutionContext,
  request: Request,
  regional: RegionalWalletConfiguration,
  environmentKeys: LaneEnvironmentKeys,
): Promise<FetchHandler> {
  return createConsoleHandler(env, ctx, request, regional, environmentKeys);
}

function createConsoleReadyCheck(env: CloudflareD1ConsoleStagingEnv): () => Promise<void> {
  const check = new ConsoleStagingReadyCheck(env);
  return check.check.bind(check);
}

class ConsoleStagingReadyCheck {
  constructor(private readonly env: CloudflareD1ConsoleStagingEnv) {}

  async check(): Promise<void> {
    await assertD1Tables({
      database: this.env.CONSOLE_DB,
      label: 'CONSOLE_DB',
      tables: CONSOLE_STAGING_READY_TABLES,
    });
  }
}

async function assertD1Tables(input: {
  readonly database: D1DatabaseLike;
  readonly label: string;
  readonly tables: readonly string[];
}): Promise<void> {
  const row = await input.database
    .prepare(
      `SELECT COUNT(*) AS table_count
         FROM sqlite_master
        WHERE type = 'table'
          AND name IN (${d1StringList(input.tables)})`,
    )
    .first<ConsoleReadyRow>();
  const count = Number(row?.table_count || 0);
  if (count !== input.tables.length) {
    throw new Error(
      `${input.label} migration has created ${count} of ${input.tables.length} staging-ready tables`,
    );
  }
}

function d1StringList(values: readonly string[]): string {
  return values.map(d1StringLiteral).join(', ');
}

function d1StringLiteral(value: string): string {
  if (!/^[a-z0-9_]+$/.test(value)) {
    throw new Error(`invalid D1 table name ${value}`);
  }
  return `'${value}'`;
}

function fetch(
  request: Request,
  env: CloudflareD1ConsoleStagingEnv,
  ctx: CfExecutionContext,
): Promise<Response> {
  return handleConsoleRequest(request, env, ctx, null);
}

/* Each later lane's Gateways and Wallet Runtimes bind `WALLET_CONSOLE` to the entrypoint of
   their network (Refactor 261). The binding fixes the lane, so a call cannot name another
   one. The first lane's Gateways bind the default entrypoint. */
export class TestnetWalletLane extends WorkerEntrypoint<CloudflareD1ConsoleStagingEnv> {
  async fetch(request: Request): Promise<Response> {
    return await handleConsoleRequest(request, this.env, this.ctx, 'testnet');
  }
}

export class MainnetWalletLane extends WorkerEntrypoint<CloudflareD1ConsoleStagingEnv> {
  async fetch(request: Request): Promise<Response> {
    return await handleConsoleRequest(request, this.env, this.ctx, 'mainnet');
  }
}

type ConsoleLane = ConsoleWalletLane<CloudflareD1ConsoleStagingEnv>;

/* The lane of a request (Refactor 261):
   - a named entrypoint fixes it;
   - a tenant activation names it in its body;
   - a dashboard request names its environment in `X-Console-Environment-Id`, and the lane is
     the one that serves that environment's key;
   - every other request takes the first lane: its Gateways, the account pages, the CLI.
   Null means that no lane serves the request. */
async function selectConsoleLane(
  request: Request,
  lanes: ConsoleWalletLanes<CloudflareD1ConsoleStagingEnv>,
  entrypointNetwork: ConsoleWalletNetwork | null,
): Promise<ConsoleLane | null> {
  if (lanes.primary.network === null) return lanes.primary;
  if (entrypointNetwork) return lanes.forNetwork(entrypointNetwork);
  if (isTenantDeploymentAutomationRequestV1(request)) {
    const body: unknown = await request
      .clone()
      .json()
      .catch(() => null);
    const deploymentLane =
      body && typeof body === 'object' && !Array.isArray(body)
        ? (body as { readonly deploymentLane?: unknown }).deploymentLane
        : undefined;
    // The first lane's route refuses another lane's activation with its own error.
    if (typeof deploymentLane !== 'string') return lanes.primary;
    return lanes.forDeploymentLane(deploymentLane) ?? lanes.primary;
  }
  const pathname = new URL(request.url).pathname;
  const environmentId = request.headers.get('X-Console-Environment-Id')?.trim();
  if (environmentId && (pathname === '/console' || pathname.startsWith('/console/'))) {
    return (
      lanes.all.find((lane) => lane.environmentKeys.admitsEnvironmentId(environmentId)) ?? null
    );
  }
  return lanes.primary;
}

async function handleConsoleRequest(
  request: Request,
  workerEnv: CloudflareD1ConsoleStagingEnv,
  ctx: CfExecutionContext,
  entrypointNetwork: ConsoleWalletNetwork | null,
): Promise<Response> {
  if (new URL(request.url).pathname.startsWith('/account-platform/'))
    return new Response(null, { status: 404 });
  if (request.method === 'OPTIONS') {
    const response = new Response(null, { status: 204 });
    withConsoleCors(response.headers, consoleCorsOrigins(workerEnv), request);
    return response;
  }
  const lane = await selectConsoleLane(
    request,
    readConsoleWalletLanes(workerEnv),
    entrypointNetwork,
  );
  if (!lane) {
    const response = Response.json(
      { ok: false, code: 'wallet_lane_unavailable' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
    withConsoleCors(response.headers, consoleCorsOrigins(workerEnv), request);
    return response;
  }
  const env = lane.env;
  if (isAccountConsoleRequest(request)) {
    const handler = await createAccountHandler(request, env, ctx);
    return handler(request, env, ctx);
  }
  if (isWalletConsoleTenantRootActiveLineageRequest(request)) {
    const response = await handleWalletConsoleTenantRootActiveLineage(
      request,
      laneTenantRootActiveLineage(
        new D1TenantRootActiveLineageResolverV1(
          env.CONSOLE_DB,
          requireEnvString(env, 'SEAMS_TENANT_STORAGE_NAMESPACE'),
        ),
        lane.environmentKeys,
      ),
    );
    withConsoleCors(response.headers, consoleCorsOrigins(env), request);
    return response;
  }
  const regional = readRegionalWalletConfiguration(env);
  const bindingTimingHeaders = new Headers();
  const tenantDeploymentReader = createD1TenantDeploymentBindingReaderV1({
    database: env.CONSOLE_DB,
    timingHeaders: bindingTimingHeaders,
  });
  if (isWalletHomeServiceRequest(request)) {
    if (regional.kind === 'unconfigured') return regionalWalletUnavailable();
    const deploymentLane = requireEnvString(env, 'SEAMS_TENANT_DEPLOYMENT_LANE');
    let active;
    let writer;
    try {
      writer = parseTenantRuntimeWriterV1(
        request.headers.get('x-seams-writer-role'),
        request.headers.get('x-seams-writer-version'),
        {
          accountId: request.headers.get('x-seams-writer-account'),
          databaseId: request.headers.get('x-seams-writer-database'),
        },
      );
      if (new URL(request.url).pathname === '/internal/wallet-placement/v1/registration-setup') {
        return await registrationSetupResponse(request, env, ctx, lane, writer, regional);
      }
      const mutation = await handleWalletRegistrationMutation(request, {
        database: env.CONSOLE_DB,
        writer,
        catalogJson: JSON.stringify(regional.catalog),
        deploymentLane,
      });
      if (mutation) return mutation;
      active = await tenantDeploymentReader.resolveRuntimeBinding(deploymentLane, writer);
    } catch (error) {
      if (!isTenantDeploymentStoreError(error)) throw error;
      return Response.json(
        { ok: false, code: 'wallet_home_writer_unauthorized' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    if (!active) {
      return Response.json(
        { ok: false, code: 'tenant_deployment_unavailable' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    if (new URL(request.url).pathname === GATEWAY_SESSION_PATH) {
      const response = await gatewaySessionResponse(
        request,
        active,
        env.CONSOLE_DB,
        JSON.stringify(regional.catalog),
      );
      const timing = bindingTimingHeaders.get('Server-Timing');
      if (timing) response.headers.append('Server-Timing', timing);
      return response;
    }
    if (request.url === WALLET_RELOCATION_ADMISSION_URL) {
      const catalog = regional.catalog;
      const runtimeVerifier = relocationRuntimeVerifier(
        regional,
        active.tenant.namespace,
        deploymentLane,
      );
      const verifier = new RelocationResourceVerifier(
        env.CONSOLE_DB,
        active.tenant.namespace,
        deploymentLane,
        readEnvString(env, 'CLOUDFLARE_API_TOKEN') ?? '',
        runtimeVerifier,
      );
      const response = await handleWalletRelocationAdmission(request, {
        database: env.CONSOLE_DB,
        catalog,
        scope: active.tenant,
        writer,
        deploymentLane,
        bindings: {
          gateways: regionalGatewayDispatch(regional),
          runtimes: regional.runtimes,
        },
        verifyResources: verifier.verify.bind(verifier),
        onAdmitted: runWalletRelocation.bind(
          null,
          relocationResumptionOptions(env, regional, lane.environmentKeys),
          'activation',
        ),
        clock: Date.now,
      });
      if (response.ok)
        ctx.waitUntil(
          resumeWalletRelocations(relocationResumptionOptions(env, regional, lane.environmentKeys)),
        );
      return response;
    }
    if (request.url === WALLET_RELOCATION_ADVANCE_URL) {
      return handleWalletRelocationAdvance(request, {
        database: env.CONSOLE_DB,
        catalog: regional.catalog,
        scope: active.tenant,
        bindings: {
          gateways: regionalGatewayDispatch(regional),
          runtimes: regional.runtimes,
        },
        clock: Date.now,
      });
    }
    const response = await handleWalletHomeServiceRequest(request, {
      writer,
      database: env.CONSOLE_DB,
      catalogJson: JSON.stringify(regional.catalog),
      admittedResources: active.resources,
      scope: active.tenant,
      environmentKey: active.mode.environment === 'development' ? 'dev' : 'prod',
      deploymentLane,
    });
    if (!response) throw new Error('Wallet home service request was not handled');
    return response;
  }
  const tenantDeploymentResponse = await createTenantDeploymentInternalBindingHandlerV1({
    deploymentLane: requireEnvString(env, 'SEAMS_TENANT_DEPLOYMENT_LANE'),
    reader: tenantDeploymentReader,
    setupAdmission: createD1TenantDeploymentSetupAdmissionReaderV1({
      database: env.CONSOLE_DB,
    }),
  })(request);
  if (tenantDeploymentResponse) {
    const timing = bindingTimingHeaders.get('Server-Timing');
    if (timing) tenantDeploymentResponse.headers.append('Server-Timing', timing);
    return tenantDeploymentResponse;
  }
  const handler = await consoleHandler(env, ctx, request, regional, lane.environmentKeys);
  const response = await handler(request, env, ctx);
  const result = new Response(response.body, response);
  withConsoleCors(result.headers, consoleCorsOrigins(env), request);
  return result;
}

async function runConsoleTenantRootRefreshResumptionV1(
  env: CloudflareD1ConsoleStagingEnv,
  environmentKeys: LaneEnvironmentKeys,
  input: { readonly scheduledTimeMs: number | undefined },
): Promise<void> {
  const namespace = requireEnvString(env, 'SEAMS_TENANT_STORAGE_NAMESPACE');
  const walletControl = createWalletControlClientBindings(env.WALLET_RUNTIME);
  const bundle = await createCloudflareD1ConsoleOnlyServiceBundle({
    bindings: { consoleDatabase: env.CONSOLE_DB },
    route: { namespace, deploymentId: requireEnvString(env, 'SEAMS_WALLET_SERVICE_DEPLOYMENT_ID') },
    adapters: { ensureSchema: false },
  });
  const resumption = createD1TenantRootOperationResumptionStoreV1({
    database: env.CONSOLE_DB,
    namespace,
    environmentKeys,
  });
  const pending = await resumption.listPending(1);
  const nowMs = input.scheduledTimeMs ?? Date.now();
  const pendingOperation = pending[0];
  if (pendingOperation) {
    const operation = pendingOperation;
    const audit = createConsoleTenantRootAuditWriterV1({
      audit: bundle.audit,
      actorType: operation.entry.triggerKind === 'scheduled' ? 'SYSTEM' : 'USER',
    });
    const operations = createD1TenantRootOperationStoreV1({
      database: env.CONSOLE_DB,
      namespace,
      orgId: operation.orgId,
      identityDigestB64u: operation.identityDigestB64u,
      custodyLineageB64u: operation.custodyLineageB64u,
    });
    await dispatchTenantRootRefreshOperationV1({
      dependencies: {
        router: {
          fetch: (request, init) => walletControl.router.fetch(new Request(request, init)),
        },
        internalServiceAuthSecret: WALLET_CONTROL_AUTH_MARKER_V1,
        audit,
        operations,
      },
      entry: operation.entry,
      orgId: operation.orgId,
      identityDigestB64u: operation.identityDigestB64u,
      custodyLineageB64u: operation.custodyLineageB64u,
      stepUpMethod: null,
      nowMs,
    });
    return;
  }

  const scheduledIntent = await createTenantRootScheduledRotationIntentV1(
    {
      grants: createD1TenantRootScheduledActiveGrantReaderV1({
        database: env.CONSOLE_DB,
        namespace,
        environmentKeys,
      }),
      state: createTenantRootSecurityStateReaderV1({
        activeRoots: new D1TenantRootActiveLineageResolverV1(env.CONSOLE_DB, namespace),
        router: walletControl.router,
        internalServiceAuthSecret: WALLET_CONTROL_AUTH_MARKER_V1,
      }),
      pending: resumption,
      operations: (scope) =>
        createD1TenantRootOperationStoreV1({
          database: env.CONSOLE_DB,
          namespace,
          ...scope,
        }),
    },
    { nowMs },
  );
  if (scheduledIntent.kind === 'created' || scheduledIntent.kind === 'retry') {
    const operation = scheduledIntent.operation;
    const operations = createD1TenantRootOperationStoreV1({
      database: env.CONSOLE_DB,
      namespace,
      orgId: operation.orgId,
      identityDigestB64u: operation.identityDigestB64u,
      custodyLineageB64u: operation.custodyLineageB64u,
    });
    await dispatchTenantRootRefreshOperationV1({
      dependencies: {
        router: {
          fetch: (request, init) => walletControl.router.fetch(new Request(request, init)),
        },
        internalServiceAuthSecret: WALLET_CONTROL_AUTH_MARKER_V1,
        audit: createConsoleTenantRootAuditWriterV1({
          audit: bundle.audit,
          actorType: 'SYSTEM',
        }),
        operations,
      },
      entry: operation.entry,
      orgId: operation.orgId,
      identityDigestB64u: operation.identityDigestB64u,
      custodyLineageB64u: operation.custodyLineageB64u,
      stepUpMethod: null,
      nowMs,
    });
  }
}

/* Account jobs run once with the account values. Each lane's control plane replays only the
   operations of its own lane (Refactor 261); one lane's failure does not stop another. */
function consoleScheduledHandler(
  lanes: ConsoleWalletLanes<CloudflareD1ConsoleStagingEnv>,
): ScheduledHandler {
  const env = lanes.primary.env;
  const namespace = requireEnvString(env, 'SEAMS_TENANT_STORAGE_NAMESPACE');
  const tenantRootRefreshResumption: TenantRootRefreshResumptionRunner = async (input) => {
    const results = await Promise.allSettled(
      lanes.all.map((lane) =>
        runConsoleTenantRootRefreshResumptionV1(lane.env, lane.environmentKeys, input),
      ),
    );
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  };
  return createCloudflareCron({
    billingMonthlyFinalization: {
      emailConsoleBaseUrl: requireEnvString(env, 'CONSOLE_BASE_URL'),
      database: env.CONSOLE_DB,
      namespace,
      providers: createStripeBillingProviderAdaptersFromEnv(env),
      ensureSchema: false,
      cronExpressions: ['0 3 * * *'],
    },
    tenantRootRefreshResumption: {
      runner: tenantRootRefreshResumption,
    },
    consoleEmailDispatch: resolveCloudflareConsoleEmailDispatchCronOptions({
      env,
      database: env.CONSOLE_DB,
      namespace,
      ensureSchema: false,
      invitationDelivery: { kind: 'ENABLED' },
    }),
  });
}

async function scheduled(
  event: CfScheduledEvent,
  workerEnv: CloudflareD1ConsoleStagingEnv,
  ctx: CfExecutionContext,
): Promise<void> {
  const lanes = readConsoleWalletLanes(workerEnv);
  const env = lanes.primary.env;
  ctx.waitUntil(
    resumeCloudflareD1AccountServices(
      { consoleDatabase: env.CONSOLE_DB },
      {
        namespace: requireEnvString(env, 'SEAMS_TENANT_STORAGE_NAMESPACE'),
        deploymentId: requireEnvString(env, 'SEAMS_WALLET_SERVICE_DEPLOYMENT_ID'),
      },
    ),
  );
  for (const lane of lanes.all) {
    const regional = readRegionalWalletConfiguration(lane.env);
    if (regional.kind !== 'configured') continue;
    ctx.waitUntil(
      resumeWalletRelocations(
        relocationResumptionOptions(lane.env, regional, lane.environmentKeys),
      ),
    );
    ctx.waitUntil(
      syncRegionalProductionAdmission({
        database: lane.env.CONSOLE_DB,
        deploymentLane: lane.deploymentLane,
        runtimes: regional.runtimes,
        nowMs: Date.now(),
      }),
    );
  }
  const handler = consoleScheduledHandler(lanes);
  await handler(event, env, ctx);
}

function relocationResumptionOptions(
  env: CloudflareD1ConsoleStagingEnv,
  regional: ConfiguredRegionalWallet,
  environmentKeys: LaneEnvironmentKeys,
) {
  return {
    database: env.CONSOLE_DB,
    catalog: regional.catalog,
    namespace: requireEnvString(env, 'SEAMS_TENANT_STORAGE_NAMESPACE'),
    environmentKeys,
    bindings: {
      gateways: regionalGatewayDispatch(regional),
      runtimes: regional.runtimes,
    },
    clock: Date.now,
  };
}

export default { fetch, scheduled };

function relocationRuntimeVerifier(
  regional: ConfiguredRegionalWallet,
  namespace: string,
  deploymentLane: string,
) {
  return createTenantD1ResourceVerifierV1({
    namespace,
    catalog: regional.catalog,
    deploymentLane,
    writers: {
      US: { gateway: regional.gateways.US, walletRuntime: regional.runtimes.US },
      WEUR: { gateway: regional.gateways.WEUR, walletRuntime: regional.runtimes.WEUR },
      APAC: { gateway: regional.gateways.APAC, walletRuntime: regional.runtimes.APAC },
      OC: { gateway: regional.gateways.OC, walletRuntime: regional.runtimes.OC },
    },
  });
}

async function registrationSetupResponse(
  request: Request,
  env: CloudflareD1ConsoleStagingEnv,
  ctx: CfExecutionContext,
  lane: ConsoleLane,
  writer: TenantRuntimeWriterV1,
  regional: ConfiguredRegionalWallet,
): Promise<Response> {
  const deploymentLane = lane.deploymentLane;
  const setup = await resolveD1RegistrationSetupBinding(
    { database: env.CONSOLE_DB },
    deploymentLane,
    writer,
  );
  if (!setup) {
    return Response.json(
      { ok: false, code: 'tenant_deployment_unavailable' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const catalog = regional.catalog;
  if (!catalog.matchesResources(setup.binding.resources)) {
    return Response.json({ ok: false, code: 'wallet_home_resources_unverified' }, { status: 503 });
  }
  const handler = await consoleHandler(env, ctx, request, regional, lane.environmentKeys);
  const operations = createWalletConsoleOpsClient({
    fetch: dispatchConsoleOperation.bind(undefined, handler, env, ctx),
  });
  return handleRegistrationSetupRequest(request, {
    database: env.CONSOLE_DB,
    catalog,
    scope: setup.binding.tenant,
    environmentKey: setup.binding.mode.environment === 'development' ? 'dev' : 'prod',
    deploymentLane,
    publishableKeyAuth: operations.publishableKeyAuth,
    environment: setup.environment ? walletProjectEnvironment(setup.environment) : null,
  });
}

function dispatchConsoleOperation(
  handler: FetchHandler,
  env: CloudflareD1ConsoleStagingEnv,
  ctx: CfExecutionContext,
  input: Request | string,
  init?: RequestInit,
): Promise<Response> {
  return handler(new Request(input, init), env, ctx);
}

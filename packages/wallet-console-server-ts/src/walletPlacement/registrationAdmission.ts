import {
  parseWalletId,
  unavailableRegistrationContext,
  type WalletRegistrationContextResult,
  type WalletRegistrationContextResolver,
} from '@seams/host/cloud-host';
import { RegistrationOfferClient } from './registrationOfferClient';
import type { WalletLifecycleRoutingPublisher } from '@seams/host/cloud-host';
import type { WalletRecoveryRoutingPublication } from '@seams/host/cloud-host';
import type { WalletRouteLocator } from './walletRouteLocators';
import type { WalletSessionLocatorPublication } from '@seams/host/cloud-host';
import {
  parseWalletRegistrationSetupReservation,
  proposeWalletRegistrationSetup,
  walletRegistrationSetupRequestDigest,
  type WalletRegistrationReservationAuthority,
} from '@seams/host/cloud-host';
import type { TenantRuntimeWriterV1 } from '../tenantDeployment/resourceVerification';
import {
  isAccountWalletId,
  RegistrationSetupAllocation,
  WalletHomeCatalog,
  WalletPlacementError,
  WalletOwnershipKey,
  type WalletRegion,
  type WalletHome,
  type WalletHomeAssignment,
  type WalletHomeReservation,
} from './home';
import { WalletHomeServiceClient } from './serviceClient';

type SetupInput = Parameters<WalletRegistrationReservationAuthority['reserve']>[0];
type SetupResult = Awaited<ReturnType<WalletRegistrationReservationAuthority['reserve']>>;

type ResolvedSetupHome =
  | {
      readonly ok: true;
      readonly assignment: WalletHomeAssignment;
      readonly code?: never;
      readonly message?: never;
      readonly unfinished?: never;
    }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      /** A setup of the account that holds the wallet. Its home can cancel it, if it has no proof. */
      readonly unfinished?: WalletHomeAssignment;
      readonly assignment?: never;
    };

function resolvedSetupHome(reservation: WalletHomeReservation): ResolvedSetupHome {
  if (reservation.ok) return { ok: true, assignment: reservation.assignment };
  const { code, assignment } = reservation;
  const holds =
    code === 'wallet_conflict' &&
    assignment?.state === 'reserved' &&
    isAccountWalletId(assignment.wallet.walletId);
  return {
    ok: false,
    code,
    message: 'Registration reservation was rejected',
    ...(holds ? { unfinished: assignment } : {}),
  };
}

export class ConsoleRegistrationHomeAdmission implements WalletRegistrationReservationAuthority {
  private routedCeremony: Awaited<ReturnType<WalletHomeServiceClient['resolveRegistrationHome']>> =
    null;
  private lastReservation: {
    operationId: string;
    digest: string;
    result: ResolvedSetupHome;
  } | null = null;

  constructor(
    private readonly options: {
      readonly service: { fetch(request: Request): Promise<Response> };
      readonly writer: TenantRuntimeWriterV1;
      readonly scope: {
        readonly namespace: string;
        readonly organizationId: string;
        readonly projectId: string;
        readonly environmentId: string;
      };
      readonly environmentKey: string;
      readonly localResource: { readonly accountId: string; readonly databaseId: string };
      readonly catalogJson: string;
      readonly ingressRegion: WalletRegion;
    },
  ) {}

  private client(): WalletHomeServiceClient {
    return new WalletHomeServiceClient(
      this.options.service,
      this.options.writer,
      this.options.scope,
      WalletHomeCatalog.parse(JSON.parse(this.options.catalogJson)),
    );
  }

  registrationOffers(): RegistrationOfferClient {
    return new RegistrationOfferClient(this.client());
  }

  identityStore(): WalletHomeServiceClient {
    return this.client();
  }

  async publishLifecycle(
    input: Parameters<WalletLifecycleRoutingPublisher['publishLifecycle']>[0],
  ) {
    return this.client().publishLifecycle(input);
  }

  async publishSignatures(
    signatures: Parameters<WalletHomeServiceClient['publishSignatures']>[0],
  ): Promise<void> {
    await this.client().publishSignatures(signatures);
  }

  async publishRecovery(input: WalletRecoveryRoutingPublication) {
    return this.client().publishRecovery(input);
  }

  async findRoute(locator: WalletRouteLocator): Promise<WalletHomeAssignment | null> {
    return this.client().findRoute(locator);
  }

  home() {
    const catalog = WalletHomeCatalog.parse(JSON.parse(this.options.catalogJson));
    const home = catalog.homeForResource(this.options.localResource);
    return { kind: 'regional' as const, region: home.region };
  }

  async publish(input: WalletSessionLocatorPublication): Promise<void> {
    await this.client().publish(input);
  }

  async resolveContext(
    input: Parameters<WalletRegistrationContextResolver['resolve']>[0],
  ): Promise<WalletRegistrationContextResult> {
    try {
      const result = await this.client().reserveAuthenticated(input, this.options.ingressRegion);
      if (!result.ok) return result.context;
      const reservation = result.reservation;
      this.lastReservation = {
        operationId: input.registration.registrationOperationId,
        digest: result.digest,
        result: resolvedSetupHome(reservation),
      };
      return result.context;
    } catch {
      return unavailableRegistrationContext();
    }
  }

  async resolveSetup(input: SetupInput): Promise<ResolvedSetupHome> {
    const scope = this.options.scope;
    const policy = input.runtimePolicyScope;
    if (
      !policy ||
      input.orgId !== scope.organizationId ||
      policy.orgId !== scope.organizationId ||
      policy.projectId !== scope.projectId ||
      policy.envId !== this.options.environmentKey
    ) {
      return {
        ok: false,
        code: 'scope_conflict',
        message: 'Registration scope differs from the authenticated deployment',
      };
    }
    const digest = await walletRegistrationSetupRequestDigest(scope.namespace, input);
    if (
      this.lastReservation?.operationId === input.request.registrationOperationId &&
      this.lastReservation.digest === digest
    ) {
      return this.lastReservation.result;
    }
    const client = this.client();
    const proposed = proposeWalletRegistrationSetup(input);
    const wallet = WalletOwnershipKey.parse({
      namespace: scope.namespace,
      organizationId: scope.organizationId,
      projectId: scope.projectId,
      environmentId: scope.environmentId,
      walletId: proposed.walletId,
    });
    const allocation = RegistrationSetupAllocation.parse({
      ceremonyId: proposed.ceremonyId,
      preparationId: proposed.preparationId,
      walletAuthorityId: proposed.walletAuthorityId,
      deviceId: proposed.deviceId,
      walletAuthMethodId: proposed.walletAuthMethodId,
    });
    const requestDigest = digest;
    const common = {
      ingressRegion: this.options.ingressRegion,
      registrationId: input.request.registrationOperationId,
      requestDigest,
      proposedRegistrationAllocation: allocation,
    };
    const result =
      input.request.wallet?.kind === 'provided'
        ? await client.reserve({ ...common, allocation: 'provided', wallet })
        : await client.reserve({ ...common, allocation: 'server_allocated', candidate: wallet });
    const resolved = resolvedSetupHome(result);
    this.lastReservation = {
      operationId: input.request.registrationOperationId,
      digest,
      result: resolved,
    };
    return resolved;
  }

  isLocal(home: WalletHome): boolean {
    return (
      home.accountId === this.options.localResource.accountId &&
      home.databaseId === this.options.localResource.databaseId
    );
  }

  async reserve(input: SetupInput): Promise<SetupResult> {
    const result = await this.resolveSetup(input);
    if (!result.ok) {
      const { unfinished, ...refusal } = result;
      if (!unfinished || !this.isLocal(unfinished.home)) return refusal;
      const { registrationAllocation, wallet, ownershipGeneration } = unfinished;
      const walletId = parseWalletId(wallet.walletId);
      if (!walletId.ok) return refusal;
      const { ceremonyId } = registrationAllocation;
      const held = { walletId: walletId.value, ceremonyId, ownershipGeneration };
      const conflict = { ...refusal, unfinished: held };
      return conflict;
    }
    const assignment = result.assignment;
    if (assignment.state === 'cancelled') {
      return {
        ok: false,
        code: 'registration_closed',
        message: 'Registration reservation is already closed',
      };
    }
    if (
      assignment.home.accountId !== this.options.localResource.accountId ||
      assignment.home.databaseId !== this.options.localResource.databaseId
    ) {
      return {
        ok: false,
        code: 'registration_home_unavailable',
        message: `Registration requires its reserved ${assignment.home.region} home`,
      };
    }
    const stored = assignment.registrationAllocation;
    return {
      ok: true,
      lifecycle: assignment.state,
      ownershipGeneration: assignment.ownershipGeneration,
      reservation: parseWalletRegistrationSetupReservation({
        walletId: assignment.wallet.walletId,
        ceremonyId: stored.ceremonyId,
        preparationId: stored.preparationId,
        walletAuthorityId: stored.walletAuthorityId,
        deviceId: stored.deviceId,
        walletAuthMethodId: stored.walletAuthMethodId,
        reservedAtMs: assignment.reservedAtMs,
      }),
    };
  }
  async placementReadHome(walletId: string): Promise<WalletHome | null> {
    return this.client().placementReadHome(
      WalletOwnershipKey.parse({ ...this.options.scope, walletId }),
    );
  }

  async findHome(
    locator: { kind: 'ceremony'; ceremonyId: string } | { kind: 'wallet'; walletId: string },
  ): Promise<WalletHomeAssignment | null> {
    const client = this.client();
    switch (locator.kind) {
      case 'ceremony':
        this.routedCeremony = await client.resolveRegistrationHome(locator.ceremonyId);
        return this.routedCeremony?.assignment ?? null;
      case 'wallet':
        return client.find(
          WalletOwnershipKey.parse({ ...this.options.scope, walletId: locator.walletId }),
        );
    }
  }

  async admitHome(input: Parameters<WalletRegistrationReservationAuthority['admitHome']>[0]) {
    const client = this.client();
    // Routing and admission share one Console observation. Local write fences
    // still serialize registration effects with cancellation and relocation.
    const routed = this.routedCeremony;
    this.routedCeremony = null;
    const resolved =
      routed?.assignment.registrationAllocation.ceremonyId === input.ceremonyId
        ? routed
        : await client.resolveRegistrationHome(input.ceremonyId);
    const assignment = resolved?.assignment;
    if (
      !resolved ||
      !assignment ||
      assignment.state === 'cancelled' ||
      assignment.wallet.walletId !== input.walletId ||
      assignment.home.accountId !== this.options.localResource.accountId ||
      assignment.home.databaseId !== this.options.localResource.databaseId
    ) {
      return {
        ok: false as const,
        code: 'wallet_home_unavailable',
        message: 'Registration home is unavailable',
      };
    }
    const admitted = resolved.admission;
    if (!admitted.ok) {
      return {
        ok: false as const,
        code: admitted.code,
        message: 'Registration execution is not admitted at this home',
      };
    }
    if (!admitted.authority.matches(assignment.wallet, assignment.ownershipGeneration)) {
      return {
        ok: false as const,
        code: 'home_conflict',
        message: 'Wallet ownership changed before registration execution',
      };
    }
    const result = {
      ok: true as const,
      ownershipGeneration: admitted.authority.generation,
      purpose: admitted.authority.purpose,
    };
    return result;
  }

  async complete(
    input: Parameters<WalletRegistrationReservationAuthority['complete']>[0],
  ): Promise<Awaited<ReturnType<WalletRegistrationReservationAuthority['complete']>>> {
    const client = this.client();
    const catalog = WalletHomeCatalog.parse(JSON.parse(this.options.catalogJson));
    // A completion changes what the directory answers to the same reservation.
    this.lastReservation = null;
    try {
      const completion = {
        wallet: WalletOwnershipKey.parse({ ...this.options.scope, walletId: input.walletId }),
        home: catalog.homeForResource(this.options.localResource),
        ceremonyId: input.ceremonyId,
      };
      switch (input.outcome) {
        case 'established':
          await client.complete({ ...completion, outcome: 'established', session: input.session });
          break;
        case 'cancelled':
          await client.complete({ ...completion, outcome: 'cancelled' });
          break;
      }
    } catch (error) {
      if (error instanceof WalletPlacementError)
        return { ok: false, code: error.code, message: error.message };
      throw error;
    }
    return { ok: true };
  }
}

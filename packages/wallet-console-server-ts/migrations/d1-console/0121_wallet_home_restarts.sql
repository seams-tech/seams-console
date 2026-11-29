-- The wallet of a Seams Auth account has one ID. When the wallet's home cancelled a setup that has no
-- wallet, the next setup of the account takes the same home, with a ceremony of its own at the next
-- ownership generation. Each generation has its own custody objects, so the new setup meets no key of
-- the old one. A request of the replaced setup that arrives later must replace nothing, so its
-- registration stays on record, with the digest of its request.
CREATE TABLE wallet_home_replaced_registrations (
  namespace TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  environment_id TEXT NOT NULL,
  registration_id TEXT NOT NULL,
  request_digest TEXT NOT NULL,
  wallet_id TEXT NOT NULL CHECK (wallet_id GLOB 'acct_*'),
  ceremony_id TEXT NOT NULL,
  PRIMARY KEY (namespace, organization_id, project_id, environment_id, registration_id)
);

CREATE TRIGGER wallet_home_restarted
AFTER UPDATE OF ceremony_id ON wallet_homes
WHEN NEW.ceremony_id != OLD.ceremony_id
BEGIN
  INSERT INTO wallet_home_replaced_registrations
    (namespace, organization_id, project_id, environment_id, registration_id, request_digest,
      wallet_id, ceremony_id)
  VALUES (OLD.namespace, OLD.organization_id, OLD.project_id, OLD.environment_id,
    OLD.registration_id, OLD.request_digest, OLD.wallet_id, OLD.ceremony_id);
END;

CREATE TRIGGER wallet_home_restart_is_new
BEFORE UPDATE OF ceremony_id ON wallet_homes
WHEN NEW.ceremony_id != OLD.ceremony_id AND (
  NEW.registration_id = OLD.registration_id OR EXISTS (
    SELECT 1 FROM wallet_home_replaced_registrations replaced
    WHERE replaced.namespace = NEW.namespace AND replaced.organization_id = NEW.organization_id
      AND replaced.project_id = NEW.project_id AND replaced.environment_id = NEW.environment_id
      AND (replaced.registration_id = NEW.registration_id
        OR replaced.ceremony_id = NEW.ceremony_id)))
BEGIN
  SELECT RAISE(ABORT, 'wallet registration was replaced');
END;

-- The home of an account's wallet commits the cancellation before it reports it, so a claim of the
-- passkey needs no reconciliation. The claim names the same wallet again in the next setup.
DROP TRIGGER wallet_home_cancel_requires_no_passkey_claim;
CREATE TRIGGER wallet_home_cancel_requires_no_passkey_claim
BEFORE UPDATE OF state ON wallet_homes
WHEN NEW.state = 'cancelled' AND NEW.wallet_id NOT GLOB 'acct_*' AND EXISTS (
  SELECT 1 FROM wallet_passkey_claims claim
  WHERE claim.namespace = NEW.namespace AND claim.organization_id = NEW.organization_id
    AND claim.project_id = NEW.project_id AND claim.environment_id = NEW.environment_id
    AND claim.wallet_id = NEW.wallet_id
)
BEGIN
  SELECT RAISE(ABORT, 'passkey claim requires regional reconciliation before cancellation');
END;

DROP TRIGGER wallet_homes_identity_immutable;
CREATE TRIGGER wallet_homes_identity_immutable
BEFORE UPDATE ON wallet_homes
WHEN NEW.namespace != OLD.namespace OR NEW.organization_id != OLD.organization_id OR
     NEW.project_id != OLD.project_id OR NEW.environment_id != OLD.environment_id OR
     NEW.wallet_id != OLD.wallet_id OR NEW.allocation != OLD.allocation OR (
       NOT (NEW.wallet_id GLOB 'acct_*' AND OLD.state = 'cancelled' AND NEW.state = 'reserved'
         AND NEW.ceremony_id != OLD.ceremony_id AND NEW.reserved_at_ms >= OLD.completed_at_ms
         AND NEW.region = OLD.region AND NEW.account_id = OLD.account_id
         AND NEW.database_id = OLD.database_id
         AND NEW.ownership_generation = OLD.ownership_generation + 1
         AND NEW.placement_state = OLD.placement_state)
       AND (NEW.registration_id != OLD.registration_id OR
         NEW.request_digest != OLD.request_digest OR NEW.ceremony_id != OLD.ceremony_id OR
         NEW.preparation_id != OLD.preparation_id OR
         NEW.wallet_authority_id != OLD.wallet_authority_id OR NEW.device_id != OLD.device_id OR
         NEW.wallet_auth_method_id != OLD.wallet_auth_method_id OR
         NEW.reserved_at_ms != OLD.reserved_at_ms))
BEGIN
  SELECT RAISE(ABORT, 'wallet identity is immutable');
END;

DROP TRIGGER wallet_homes_terminal_state;
CREATE TRIGGER wallet_homes_terminal_state
BEFORE UPDATE OF state, completed_at_ms ON wallet_homes
WHEN NEW.state != OLD.state OR NEW.completed_at_ms IS NOT OLD.completed_at_ms
BEGIN
  SELECT CASE WHEN NOT (
      OLD.state = 'reserved' AND NEW.state != 'reserved'
    ) AND NOT (
      OLD.state = 'cancelled' AND NEW.state = 'reserved' AND NEW.completed_at_ms IS NULL
        AND NEW.wallet_id GLOB 'acct_*' AND NEW.ceremony_id != OLD.ceremony_id
    ) THEN RAISE(ABORT, 'wallet registration transition is invalid') END;
END;

-- Only a move changes the placement of a ceremony. A restart changes the generation.
DROP TRIGGER wallet_homes_placement_transition;
CREATE TRIGGER wallet_homes_placement_transition
BEFORE UPDATE OF region, account_id, database_id, ownership_generation, placement_state ON wallet_homes
WHEN (NEW.region != OLD.region OR NEW.account_id != OLD.account_id OR
     NEW.database_id != OLD.database_id OR NEW.ownership_generation != OLD.ownership_generation OR
     NEW.placement_state != OLD.placement_state)
  -- A restart has another ceremony, and the trigger of the identity checks the whole row.
  AND NEW.ceremony_id = OLD.ceremony_id
BEGIN
  SELECT CASE WHEN OLD.state != 'established' OR NOT EXISTS (
    SELECT 1 FROM wallet_relocations move
    WHERE move.namespace = OLD.namespace AND move.organization_id = OLD.organization_id
      AND move.project_id = OLD.project_id AND move.environment_id = OLD.environment_id
      AND move.wallet_id = OLD.wallet_id AND (
        (move.source_generation = OLD.ownership_generation
          AND move.source_region = OLD.region AND move.source_account_id = OLD.account_id
          AND move.source_database_id = OLD.database_id AND (
            (move.state = 'freezing' AND OLD.placement_state = 'active' AND NEW.placement_state = 'paused'
              AND NEW.region = OLD.region AND NEW.account_id = OLD.account_id
              AND NEW.database_id = OLD.database_id AND NEW.ownership_generation = OLD.ownership_generation) OR
            (move.state = 'cutover' AND move.destination_activation_json IS NULL
              AND OLD.placement_state = 'paused' AND NEW.placement_state = 'paused'
              AND NEW.region = move.destination_region AND NEW.account_id = move.destination_account_id
              AND NEW.database_id = move.destination_database_id
              AND NEW.ownership_generation = move.destination_generation)
          )) OR
        (move.state = 'cutover' AND move.destination_activation_json IS NOT NULL
          AND move.destination_generation = OLD.ownership_generation
          AND move.destination_region = OLD.region AND move.destination_account_id = OLD.account_id
          AND move.destination_database_id = OLD.database_id
          AND OLD.placement_state = 'paused' AND NEW.placement_state = 'active'
          AND NEW.region = OLD.region AND NEW.account_id = OLD.account_id
          AND NEW.database_id = OLD.database_id AND NEW.ownership_generation = OLD.ownership_generation)
      )
  ) THEN RAISE(ABORT, 'wallet placement transition requires its relocation') END;
END;

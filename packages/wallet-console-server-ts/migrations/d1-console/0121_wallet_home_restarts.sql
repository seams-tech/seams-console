-- The wallet of a Seams Auth account has one ID. When the wallet's home cancelled a setup that had no
-- proof, the next setup of the account takes the same home, with a ceremony of its own.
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
         AND NEW.ownership_generation = OLD.ownership_generation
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

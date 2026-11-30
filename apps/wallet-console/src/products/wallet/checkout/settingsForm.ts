import React from 'react';
import {
  CheckoutRequestError,
  saveCheckoutConfig,
  type CheckoutConfig,
  type CheckoutSettings,
  type SavedCheckoutConfig,
} from './consoleCheckoutApi';
import type { WalletRequestScope } from '../consoleWalletHttp';

/**
 * A draft of some of the settings, and the settings that it came from with their version. A save
 * sends the draft on top of `base` and names `version`, so the checkout refuses it after a newer
 * save.
 */
export type SettingsForm<Draft> = {
  readonly base: CheckoutConfig | null;
  readonly version: number;
  readonly draft: Draft;
};

export function settingsFormOf<Draft>(
  config: CheckoutConfig | null,
  version: number,
  draftOf: (config: CheckoutConfig | null) => Draft,
): SettingsForm<Draft> {
  return { base: config, version, draft: draftOf(config) };
}

export const sameValue = (one: unknown, other: unknown): boolean =>
  JSON.stringify(one) === JSON.stringify(other);

/**
 * The form of one card of the settings page. A newer read replaces a draft that the member did
 * not change. A changed draft keeps its version, so the checkout refuses its save after the change
 * of another member. The cards of one page change other fields, so a changed draft moves onto a
 * newer version when this page made each save up to it (`savedHere`).
 */
export function useSettingsForm<Draft>(
  settings: CheckoutSettings,
  draftOf: (config: CheckoutConfig | null) => Draft,
  savedHere: ReadonlySet<number>,
): readonly [SettingsForm<Draft>, React.Dispatch<React.SetStateAction<SettingsForm<Draft>>>] {
  const { config, configVersion } = settings;
  const [form, setForm] = React.useState(() => settingsFormOf(config, configVersion, draftOf));
  React.useEffect(() => {
    setForm((current) => {
      // A read that is older than the form's own save changes nothing.
      if (configVersion <= current.version) return current;
      const read = settingsFormOf(config, configVersion, draftOf);
      if (sameValue(current.draft, draftOf(current.base))) return read;
      for (let version = current.version + 1; version <= configVersion; version += 1) {
        if (!savedHere.has(version)) return current;
      }
      return { ...read, draft: current.draft };
    });
  }, [config, configVersion, draftOf, savedHere]);
  return [form, setForm];
}

/** The saves of the cards of one settings page. */
export type SettingsSaves = {
  /** The versions that the saves of this page made. */
  readonly savedHere: ReadonlySet<number>;
  /** True while a card saves. The save of another card would name the version before it. */
  readonly busy: boolean;
  /** Saves `config` on top of `version`. */
  readonly save: (version: number, config: CheckoutConfig) => Promise<SavedCheckoutConfig>;
};

/**
 * One save at a time for the cards of a settings page. `onSaved` gets each save at once, so each
 * card learns the new version before the next read. After a save with no answer, a refusal of a
 * later save of the same version can come from that save: its outcome stays unknown.
 */
export function useSettingsSaves(
  scope: WalletRequestScope,
  onSaved: (saved: SavedCheckoutConfig) => void,
): SettingsSaves {
  const [savedHere, setSavedHere] = React.useState<ReadonlySet<number>>(() => new Set());
  const [busy, setBusy] = React.useState(false);
  const lost = React.useRef(new Set<number>());
  const save = React.useCallback(
    async (version: number, config: CheckoutConfig): Promise<SavedCheckoutConfig> => {
      setBusy(true);
      try {
        const saved = await saveCheckoutConfig(scope, version, config);
        setSavedHere((before) => new Set([...before, saved.configVersion]));
        onSaved(saved);
        return saved;
      } catch (failure: unknown) {
        if (!(failure instanceof CheckoutRequestError)) throw failure;
        if (failure.outcomeUnknown) lost.current.add(version);
        if (failure.code === 'config_outdated' && lost.current.has(version)) {
          throw new CheckoutRequestError(failure.code, true, failure.message);
        }
        throw failure;
      } finally {
        setBusy(false);
      }
    },
    [scope, onSaved],
  );
  return { savedHere, busy, save };
}

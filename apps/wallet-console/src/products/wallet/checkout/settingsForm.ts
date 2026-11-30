import React from 'react';
import type { CheckoutConfig, CheckoutSettings } from './consoleCheckoutApi';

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

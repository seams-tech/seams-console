import React from 'react';
import { t } from '@core/i18n';
import { formatMoney, methodLabel, sortMethods } from './checkoutPresentation';
import {
  saveCheckoutConfig,
  type CheckoutConfig,
  type CheckoutSettings,
  type CheckoutTheme,
} from './consoleCheckoutApi';
import { useWalletRequestScope } from '../consoleWalletHttp';
import { SaveActions, saveFailedText, type SaveState } from './SettingsSave';
import { settingsFormOf, useSettingsForm } from './settingsForm';

/** The frame's own look, from `packages/checkout/src/frame/styles.ts` of `seams-wallet`. */
const SEAMS_LOOK = { accent: '#1f2937', radius: 10, buttonHeight: 48 } as const;
/** The ranges that the checkout accepts. */
const RADIUS = { min: 0, max: 32 } as const;
const BUTTON_HEIGHT = { min: 36, max: 64 } as const;
const FONTS = ['Noto Sans JP', 'Georgia'] as const;
const ACCENT = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const PREVIEW_AMOUNT = { amount: 4600, currency: 'JPY' } as const;

type ThemeDraft = {
  readonly accent: string;
  readonly radius: number;
  readonly buttonHeight: number;
  /** Empty: the system font. */
  readonly fontFamily: string;
};

function themeDraftOf(config: CheckoutConfig | null): ThemeDraft {
  const theme = config?.theme ?? {};
  return {
    accent: theme.accent ?? SEAMS_LOOK.accent,
    radius: theme.radius ?? SEAMS_LOOK.radius,
    buttonHeight: theme.buttonHeight ?? SEAMS_LOOK.buttonHeight,
    fontFamily: theme.fontFamily ?? '',
  };
}

/** The values that are not the Seams look. The checkout keeps only these. */
function themeOf(draft: ThemeDraft): CheckoutTheme {
  const accent = draft.accent.trim();
  return {
    ...(accent.toLowerCase() === SEAMS_LOOK.accent ? {} : { accent }),
    ...(draft.radius === SEAMS_LOOK.radius ? {} : { radius: draft.radius }),
    ...(draft.buttonHeight === SEAMS_LOOK.buttonHeight ? {} : { buttonHeight: draft.buttonHeight }),
    ...(draft.fontFamily ? { fontFamily: draft.fontFamily } : {}),
  };
}

/** `#rgb` as `#rrggbb`, which a colour input needs. */
function longHex(accent: string): string {
  return accent.length === 4
    ? `#${[...accent.slice(1)].map((digit) => digit + digit).join('')}`
    : accent;
}

/** Black or white: the text colour with the larger contrast on the accent, as the frame does. */
function textOn(accent: string): string {
  const [red = 0, green = 0, blue = 0] = (longHex(accent).slice(1).match(/../g) ?? []).map(
    (pair) => {
      const value = Number.parseInt(pair, 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    },
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 0.179 ? '#000000' : '#ffffff';
}

/** The frame's method list and pay button with the draft's values. */
function ThemePreview(props: {
  readonly draft: ThemeDraft;
  readonly methods: readonly string[];
}): React.JSX.Element {
  const { draft, methods } = props;
  const accent = ACCENT.test(draft.accent.trim()) ? draft.accent.trim() : SEAMS_LOOK.accent;
  const corner = `${draft.radius}px`;
  const amount = formatMoney(PREVIEW_AMOUNT);
  return (
    <div className="checkout-theme-preview" aria-label={t('checkoutThemePreview')} role="img">
      <div
        className="checkout-theme-frame"
        style={{
          borderRadius: corner,
          fontFamily: draft.fontFamily ? `${draft.fontFamily}, system-ui, sans-serif` : undefined,
        }}
      >
        <p className="checkout-theme-amount">{amount}</p>
        {methods.map((method, index) => (
          <div
            key={method}
            className="checkout-theme-method"
            style={{ borderRadius: corner, ...(index === 0 ? { borderColor: accent } : {}) }}
            data-selected={index === 0}
          >
            {methodLabel(method)}
          </div>
        ))}
        <div
          className="checkout-theme-pay"
          style={{
            background: accent,
            color: textOn(accent),
            borderRadius: corner,
            height: `${draft.buttonHeight}px`,
          }}
        >
          {t('checkoutThemePay', { amount })}
        </div>
      </div>
    </div>
  );
}

/** The look of the checkout frame for each page of this environment. */
export function ThemeCard(props: {
  readonly settings: CheckoutSettings;
  readonly canManage: boolean;
  /** The versions that the saves of this page made. */
  readonly savedHere: ReadonlySet<number>;
  readonly onSaved: (version: number) => Promise<void>;
}): React.JSX.Element {
  const { settings, canManage, savedHere, onSaved } = props;
  const scope = useWalletRequestScope();
  const [form, setForm] = useSettingsForm(settings, themeDraftOf, savedHere);
  const { draft } = form;
  const [accentError, setAccentError] = React.useState('');
  const [save, setSave] = React.useState<SaveState>({ kind: 'idle' });
  const disabled = !canManage || save.kind === 'saving';
  const ids = {
    accent: React.useId(),
    radius: React.useId(),
    height: React.useId(),
    font: React.useId(),
  };
  const routed = sortMethods(Object.keys(form.base?.routing ?? {})).slice(0, 3);
  const fonts =
    draft.fontFamily && !FONTS.some((font) => font === draft.fontFamily)
      ? [...FONTS, draft.fontFamily]
      : FONTS;

  function edit(change: Partial<ThemeDraft>): void {
    setForm((current) => ({ ...current, draft: { ...current.draft, ...change } }));
    setAccentError('');
    setSave({ kind: 'idle' });
  }

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const { base } = form;
    if (!base) return;
    if (!ACCENT.test(draft.accent.trim())) return setAccentError(t('checkoutThemeAccentInvalid'));
    setSave({ kind: 'saving' });
    try {
      const { theme: _, ...others } = base;
      const theme = themeOf(draft);
      // The fields that this card does not show stay as they are.
      const config = Object.keys(theme).length > 0 ? { ...others, theme } : others;
      const saved = await saveCheckoutConfig(scope, form.version, config);
      setForm(settingsFormOf(saved.config, saved.configVersion, themeDraftOf));
      setSave({ kind: 'saved' });
      await onSaved(saved.configVersion);
    } catch (failure: unknown) {
      setSave({ kind: 'failed', message: saveFailedText(failure, false) });
    }
  }

  return (
    <form className="checkout-card" noValidate onSubmit={(event) => void submit(event)}>
      <section aria-labelledby="checkout-theme">
        <h2 id="checkout-theme">{t('checkoutThemeTitle')}</h2>
        <p className="dashboard-form-hint">{t('checkoutThemeLead')}</p>
        <div className="checkout-theme">
          <div className="checkout-theme-fields">
            <div className="dashboard-form-field">
              <label className="checkout-label" htmlFor={ids.accent}>
                {t('checkoutThemeAccent')}
              </label>
              <div className="checkout-theme-accent">
                <input
                  type="color"
                  aria-label={t('checkoutThemeAccentPicker')}
                  value={
                    ACCENT.test(draft.accent.trim())
                      ? longHex(draft.accent.trim())
                      : SEAMS_LOOK.accent
                  }
                  disabled={disabled}
                  onChange={(event) => edit({ accent: event.target.value })}
                />
                <input
                  id={ids.accent}
                  className="dashboard-input"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={7}
                  aria-invalid={Boolean(accentError)}
                  aria-describedby={accentError ? `${ids.accent}-note` : undefined}
                  value={draft.accent}
                  disabled={disabled}
                  onChange={(event) => edit({ accent: event.target.value })}
                />
              </div>
              {accentError ? (
                <p
                  className="dashboard-form-hint dashboard-form-hint--error"
                  id={`${ids.accent}-note`}
                >
                  {accentError}
                </p>
              ) : null}
            </div>
            <div className="dashboard-form-field">
              <label className="checkout-label" htmlFor={ids.radius}>
                {t('checkoutThemeRadius', { value: String(draft.radius) })}
              </label>
              <input
                id={ids.radius}
                type="range"
                min={RADIUS.min}
                max={RADIUS.max}
                step={1}
                value={draft.radius}
                disabled={disabled}
                onChange={(event) => edit({ radius: Number(event.target.value) })}
              />
            </div>
            <div className="dashboard-form-field">
              <label className="checkout-label" htmlFor={ids.height}>
                {t('checkoutThemeButtonHeight', { value: String(draft.buttonHeight) })}
              </label>
              <input
                id={ids.height}
                type="range"
                min={BUTTON_HEIGHT.min}
                max={BUTTON_HEIGHT.max}
                step={1}
                value={draft.buttonHeight}
                disabled={disabled}
                onChange={(event) => edit({ buttonHeight: Number(event.target.value) })}
              />
            </div>
            <div className="dashboard-form-field">
              <label className="checkout-label" htmlFor={ids.font}>
                {t('checkoutThemeFont')}
              </label>
              <select
                id={ids.font}
                className="dashboard-input"
                aria-describedby={`${ids.font}-note`}
                value={draft.fontFamily}
                disabled={disabled}
                onChange={(event) => edit({ fontFamily: event.target.value })}
              >
                <option value="">{t('checkoutThemeFontSystem')}</option>
                {fonts.map((font) => (
                  <option key={font} value={font}>
                    {font}
                  </option>
                ))}
              </select>
              <p className="dashboard-form-hint" id={`${ids.font}-note`}>
                {t('checkoutThemeFontHint')}
              </p>
            </div>
          </div>
          <ThemePreview draft={draft} methods={routed.length > 0 ? routed : ['card']} />
        </div>
      </section>
      <SaveActions save={save} canManage={canManage}>
        <button
          type="button"
          className="dashboard-pagination-button dashboard-pagination-button--secondary"
          disabled={save.kind === 'saving'}
          onClick={() => edit(themeDraftOf(null))}
        >
          {t('checkoutThemeReset')}
        </button>
      </SaveActions>
    </form>
  );
}

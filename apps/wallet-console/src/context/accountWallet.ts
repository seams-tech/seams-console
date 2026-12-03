import {
  createSeamsAuth,
  emailCode,
  passkey,
  type AuthAppearance,
  type AuthLocale,
  type AuthMenuCopy,
  type SeamsAuth,
} from '@seams/auth/client';
import { createMpcWallet, type MpcWallet } from '@seams/mpc-wallet/client';
import type { SeamsConfigsInput } from '@seams/mpc-wallet/react';
import type { FrontendDeployment } from '@/frontendConfig';

// The account of a lane whose accounts are on. Seams Auth signs the user in, in the account
// frame on the Wallet origin, and the wallet of the account opens after the sign-in. A lane whose
// accounts are off has none, and its pages keep the Wallet's own sign-in.

export type AccountWallet = { readonly auth: SeamsAuth; readonly wallet: MpcWallet };

// The words of the Wallet's own card, so the account card reads as before.
const WALLET_COPY: Readonly<Record<AuthLocale, AuthMenuCopy>> = {
  en: {
    signInLabel: 'Unlock wallet',
    title: 'Welcome back',
    subtitle: '',
    passkeyCta: 'Unlock with passkey',
    signInPrompt: 'Already have a wallet?',
    createLabel: 'Create a wallet',
    createTitle: 'Create a wallet',
    createSubtitle: '',
    createAccountCta: 'Create wallet with passkey',
    createPrompt: "Don't have a wallet?",
  },
  ja: {
    signInLabel: 'ウォレットのロックを解除',
    title: 'おかえりなさい',
    subtitle: '',
    passkeyCta: 'パスキーでロック解除',
    signInPrompt: 'すでにウォレットをお持ちですか？',
    createLabel: 'ウォレットを作成',
    createTitle: 'ウォレットを作成',
    createSubtitle: '',
    createAccountCta: 'パスキーでウォレットを作成',
    createPrompt: 'ウォレットをお持ちでないですか？',
  },
};

/** The card's part of the wallet's appearance: its mode, colors and shapes. */
export function authAppearance(appearance: SeamsConfigsInput['appearance']): AuthAppearance {
  const { mode, colors, shape } = appearance?.theme ?? {};
  return {
    theme: {
      ...(mode === 'light' || mode === 'dark' ? { mode } : {}),
      ...(colors ? { colors } : {}),
      ...(shape ? { shape } : {}),
    },
  };
}

/** Seams Auth and the wallet of the account, or null when the lane's accounts are off. */
export function createAccountWallet(
  deployment: FrontendDeployment,
  sdkConfig: SeamsConfigsInput,
): AccountWallet | null {
  if (!deployment.accountOrigin) return null;
  const locale: AuthLocale = sdkConfig.appearance?.locale === 'ja' ? 'ja' : 'en';
  const auth = createSeamsAuth({
    accountOrigin: deployment.accountOrigin,
    publishableKey: deployment.publishableKey,
    environmentId: deployment.projectEnvironmentId,
    methods: [passkey(), emailCode()],
    locale,
    copy: WALLET_COPY[locale],
    appearance: authAppearance(sdkConfig.appearance),
  });
  return { auth, wallet: createMpcWallet({ ...sdkConfig, auth }) };
}

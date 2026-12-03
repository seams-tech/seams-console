import { createRoot } from 'react-dom/client';
import { SeamsAuthProvider } from '@seams/auth/react';
import {
  MpcWalletProvider,
  SeamsWebProvider,
  TransactionReviewHost,
  WalletSettingsPage,
} from '@seams/mpc-wallet/react';
import '@seams/mpc-wallet/styles.css';
import '@fontsource/hanken-grotesk/400.css';
import '@fontsource/hanken-grotesk/500.css';
import '@fontsource/hanken-grotesk/600.css';
import { buildSeamsSdkConfig, loadWalletHostDeployment } from '../src/frontendConfig';
import { createAccountWallet } from '../src/context/accountWallet';
import './styles.css';

async function mountWalletSettings(): Promise<void> {
  const element = document.getElementById('root');
  if (!element) throw new Error('Missing wallet settings root');
  const root = createRoot(element);
  try {
    const deployment = await loadWalletHostDeployment(import.meta.env, window.location.origin);
    const config = {
      ...buildSeamsSdkConfig(deployment),
      appearance: { theme: { id: 'default', mode: 'light' as const } },
    };
    const page = (
      <TransactionReviewHost>
        <WalletSettingsPage />
      </TransactionReviewHost>
    );
    // A lane whose accounts are on opens the wallet of the signed-in account.
    const account = createAccountWallet(deployment, config);
    root.render(
      account ? (
        <SeamsAuthProvider auth={account.auth}>
          <MpcWalletProvider wallet={account.wallet}>{page}</MpcWalletProvider>
        </SeamsAuthProvider>
      ) : (
        <SeamsWebProvider config={config}>{page}</SeamsWebProvider>
      ),
    );
  } catch (error) {
    console.error('Unable to load wallet settings', error);
    root.render(
      <main className="wallet-load-error" role="alert">
        <h1>Wallet settings are unavailable</h1>
        <p>We could not connect to your wallet. Please reload this page to try again.</p>
      </main>,
    );
  }
}

void mountWalletSettings();

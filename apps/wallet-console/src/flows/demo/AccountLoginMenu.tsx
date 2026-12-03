import type { MenuOptions, MenuResult } from '@seams/auth/client';
import { SeamsAuthMenu } from '@seams/auth/react';
import type { MpcWallet } from '@seams/mpc-wallet/client';
import { useMpcWallet, useSeams, type HostedAuthMenuMode } from '@seams/mpc-wallet/react';
import React from 'react';
import { toast } from 'sonner';

import './PasskeyLoginMenu.css';
import { locale } from '@/marketing/i18n/browser';

// The homepage card on a lane whose accounts are on. The account frame draws the Seams card in
// the page. After the sign-in, the wallet of the account opens with its own proof.

type AccountLoginMenuProps = {
  defaultModeWhenNoDetectedAccount?: HostedAuthMenuMode;
};

const RESTORE_OPTIONS: Readonly<Record<'en' | 'ja', MenuOptions>> = {
  en: {
    label: 'Recover or link wallet',
    display: 'collapsible',
    items: [
      {
        id: 'linked_device',
        title: 'Link this device',
        detail: 'Scan a code with your other device',
        icon: 'link_device',
      },
      {
        id: 'recovery_code',
        title: 'Recover wallet',
        detail: 'Use your recovery code',
        icon: 'recovery',
      },
    ],
  },
  ja: {
    label: 'ウォレットを復元または連携',
    display: 'collapsible',
    items: [
      {
        id: 'linked_device',
        title: 'このデバイスを連携',
        detail: '別のデバイスでコードをスキャン',
        icon: 'link_device',
      },
      {
        id: 'recovery_code',
        title: 'ウォレットを復元',
        detail: 'リカバリーコードを使用',
        icon: 'recovery',
      },
    ],
  },
};

type WalletOutcome =
  | { readonly kind: 'opened'; readonly walletId: string; readonly message: string }
  | { readonly kind: 'cancelled' };

const CANCELLED: WalletOutcome = { kind: 'cancelled' };

/** Opens the wallet for the end of the card: a new wallet, an unlock or a restore. */
async function openWallet(wallet: MpcWallet, result: MenuResult): Promise<WalletOutcome> {
  switch (result.kind) {
    case 'signed_in': {
      if (result.intent === 'create') {
        const created = await wallet.create();
        if (created.kind === 'cancelled') return CANCELLED;
        const walletId = String(created.wallet.walletId);
        return { kind: 'opened', walletId, message: `Registration completed: ${walletId}` };
      }
      const unlocked = await wallet.unlock();
      if (unlocked.kind === 'cancelled') return CANCELLED;
      const walletId = String(unlocked.walletId);
      return { kind: 'opened', walletId, message: `Logged in as ${walletId}` };
    }
    case 'option': {
      if (result.id !== 'recovery_code' && result.id !== 'linked_device') return CANCELLED;
      const restored = await wallet.restore({ with: result.id });
      if (restored.kind === 'cancelled') return CANCELLED;
      const walletId = String(restored.walletId);
      return { kind: 'opened', walletId, message: `Logged in as ${walletId}` };
    }
    case 'cancelled':
      return CANCELLED;
    default: {
      const exhaustive: never = result;
      throw new Error(`Unknown auth menu result: ${JSON.stringify(exhaustive)}`);
    }
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  return 'The wallet could not open. Try again.';
}

export function AccountLoginMenu(props: AccountLoginMenuProps) {
  const wallet = useMpcWallet();
  const { refreshSession, walletLockState } = useSeams();
  // Each round mounts the card again: the card ends after one result.
  const [round, setRound] = React.useState(0);
  // The card's last height, which the stack keeps while the wallet opens, so the hero holds still.
  const [reservedHeightCssPx, setReservedHeightCssPx] = React.useState<number | null>(null);
  const cardRef = React.useRef<HTMLDivElement>(null);
  const lastHeightCssPx = React.useRef(0);

  React.useEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const observer = new ResizeObserver(() => {
      const height = card.getBoundingClientRect().height;
      if (height <= 0) return;
      lastHeightCssPx.current = height;
      setReservedHeightCssPx(null);
    });
    observer.observe(card);
    return () => observer.disconnect();
  }, [round]);

  const onResult = React.useCallback(
    (result: MenuResult) => {
      setReservedHeightCssPx(lastHeightCssPx.current || null);
      openWallet(wallet, result)
        .then((outcome) => {
          if (outcome.kind === 'cancelled') {
            toast.info('Wallet authentication cancelled', { id: 'login' });
            setRound((current) => current + 1);
            return;
          }
          toast.success(outcome.message, { id: 'login' });
          void refreshSession(outcome.walletId).catch(() => {});
        })
        .catch((error: unknown) => {
          console.error('[AccountLoginMenu]', error);
          toast.error(errorMessage(error), { id: 'login' });
          setRound((current) => current + 1);
        });
    },
    [refreshSession, wallet],
  );

  const onError = React.useCallback((error: unknown) => {
    console.error('[AccountLoginMenu]', error);
    toast.error(errorMessage(error), { id: 'login' });
  }, []);

  const intent = props.defaultModeWhenNoDetectedAccount === 'register' ? 'create' : 'sign_in';
  const cleaningUp = walletLockState.kind === 'cleaning_up';

  return (
    <div
      className="passkey-login-container-root"
      aria-busy={cleaningUp}
      data-wallet-lock-state={walletLockState.kind}
      inert={cleaningUp}
    >
      {walletLockState.kind === 'idle' ? (
        <div
          className="landing-auth-menu-stack"
          style={reservedHeightCssPx ? { minHeight: reservedHeightCssPx } : undefined}
        >
          <div ref={cardRef} key={round}>
            <SeamsAuthMenu
              intent={intent}
              options={RESTORE_OPTIONS[locale === 'ja' ? 'ja' : 'en']}
              onResult={onResult}
              onError={onError}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

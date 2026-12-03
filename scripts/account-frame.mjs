import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  ACCOUNT_FRAME_PATH,
  ACCOUNT_FRAME_SCRIPT,
  accountFrameCsp,
  accountFrameHtml,
} from '@seams/host/account-origin';
import { getWalletServiceHtml } from '@seams/host/wallet-origin-html';
import { accountsAuthWorker } from '../packages/wallet-console-server-ts/scripts/gateway-deployment-config.mjs';

// The part of the Wallet origin that belongs to the Auth Worker of the lane (Refactor 251): the
// account frame, and the Gateway that the Wallet document talks to.

const require = createRequire(import.meta.url);
const ACCOUNT_CONFIG_PATTERN =
  /<script type="application\/json" id="seams-account-config">(.*?)<\/script>/su;
const GATEWAY_PIN_PATTERN = /<meta name="seams-gateway-origin" content="[^"]*" \/>/u;

/* What the frame says about the audience `wallet` when it asks the user for a proof. */
const PURPOSES = Object.freeze({
  wallet: { en: 'This proof is for your wallet.', ja: 'この確認はウォレットのために使われます。' },
});

/* The Auth Worker of a lane whose accounts are on, or null. */
function laneAuthWorker(lane) {
  if (lane.provisioning.kind !== 'provisioned') return null;
  return accountsAuthWorker(lane.provisioning.gatewayDeploymentConfig);
}

/* The origin of the account frame, which is the Wallet origin of a lane whose accounts are on,
   or null. The pages of the lane give it to `createSeamsAuth`. */
export function accountOrigin(lane) {
  return laneAuthWorker(lane) ? lane.walletOrigin : null;
}

export function accountFrameUrl(lane) {
  const origin = accountOrigin(lane);
  return origin ? `${origin}${ACCOUNT_FRAME_PATH}` : null;
}

function frameConfig(lane) {
  return {
    authApiUrl: laneAuthWorker(lane).origin,
    rpId: new URL(lane.walletOrigin).hostname,
    purposes: PURPOSES,
  };
}

/* Writes the account frame into the Wallet host of the lane, with its Content-Security-Policy.
   Each page can embed the frame. The Auth Worker answers only a page that the publishable key
   allows, so no frame-ancestors. A lane whose accounts are off gets nothing. */
export function writeAccountFrame(lane, output) {
  if (!laneAuthWorker(lane)) return;
  const config = frameConfig(lane);
  const directory = path.join(output, ...ACCOUNT_FRAME_PATH.split('/').filter(Boolean));
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'index.html'), accountFrameHtml(config));
  fs.copyFileSync(
    require.resolve(`@seams/host/account-origin/${ACCOUNT_FRAME_SCRIPT}`),
    path.join(directory, ACCOUNT_FRAME_SCRIPT),
  );
  fs.appendFileSync(
    path.join(output, '_headers'),
    `\n${ACCOUNT_FRAME_PATH}*\n  Cache-Control: no-store\n` +
      `  Content-Security-Policy: ${accountFrameCsp(config)}\n` +
      '  X-Content-Type-Options: nosniff\n',
  );
}

/* Pins the lane's Gateway in the Wallet document of a lane whose accounts are on: a page that names a Gateway of its own could otherwise relay the owner's proofs to the real one. */
export function pinWalletGateway(lane, output) {
  if (!laneAuthWorker(lane)) return;
  const document = path.join(output, 'wallet-service', 'index.html');
  const pin = GATEWAY_PIN_PATTERN.exec(
    getWalletServiceHtml('/sdk', 'runtime', lane.gatewayOrigin),
  )?.[0];
  const html = fs.readFileSync(document, 'utf8');
  if (!pin || html.split('<title>').length !== 2 || GATEWAY_PIN_PATTERN.test(html)) {
    throw new Error('The Wallet document cannot take the Gateway pin');
  }
  fs.writeFileSync(document, html.replace('<title>', `${pin}\n    <title>`));
}

/* The two files of the frame as the public host serves them. */
export function accountFrameSmokeChecks(lane) {
  if (!laneAuthWorker(lane)) return [];
  const expected = JSON.stringify(frameConfig(lane));
  const csp = accountFrameCsp(frameConfig(lane));
  return [
    {
      path: ACCOUNT_FRAME_PATH,
      isReady: async (response) => {
        if (!response.ok || response.headers.get('content-security-policy') !== csp) return false;
        const config = ACCOUNT_CONFIG_PATTERN.exec(await response.text())?.[1];
        return config !== undefined && JSON.stringify(JSON.parse(config)) === expected;
      },
    },
    {
      path: `${ACCOUNT_FRAME_PATH}${ACCOUNT_FRAME_SCRIPT}`,
      isReady: (response) =>
        response.ok && /javascript/u.test(response.headers.get('content-type') ?? ''),
    },
  ];
}

/* The Wallet document names the Gateway exactly when the accounts of the lane are on. */
export function walletDocumentPinCheck(lane) {
  return {
    path: '/wallet-service/index.html',
    isReady: async (response) => {
      if (!response.ok) return false;
      const pinned = /name="seams-gateway-origin" content="([^"]*)"/u.exec(await response.text());
      return laneAuthWorker(lane) ? pinned?.[1] === lane.gatewayOrigin : pinned === null;
    },
  };
}

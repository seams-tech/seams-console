import { expect, test } from '@playwright/test';
import { authenticationHome } from '../../packages/wallet-console-server-ts/src/walletPlacement/authenticationDispatch';

// The paths of the Auth Worker and of an email statement go to the home of the wallet.

const ACCOUNT_ID = 'acct_0123456789abcdefABCDEF';
const ASSIGNMENT = { state: 'established', wallet: { walletId: ACCOUNT_ID } };

async function homeOf(path: string, body: object, assignment: object | null = ASSIGNMENT) {
  const asked: unknown[] = [];
  const authority = {
    findHome: async (locator: unknown) => {
      asked.push(locator);
      return assignment;
    },
  };
  const request = new Request(`https://gateway.example.test${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const home = await authenticationHome(request, authority as never, undefined, null);
  return { home, asked };
}

for (const [path, body] of [
  ['/wallet/method-removal', { accountId: ACCOUNT_ID, notice: 'signed' }],
  ['/wallet/method-source', { accountId: ACCOUNT_ID, request: 'signed' }],
  ['/wallet/email-otp/statement', { walletId: ACCOUNT_ID, statement: 'signed' }],
] as const) {
  test(`${path} goes to the home of the wallet`, async () => {
    const { home, asked } = await homeOf(path, body);
    expect(home).toMatchObject({ kind: 'resolved' });
    expect(asked).toEqual([{ kind: 'wallet', walletId: ACCOUNT_ID }]);
    expect((await homeOf(path, {})).home).toMatchObject({ kind: 'rejected' });
  });
}

test('a message about an account with no wallet is answered here, after its check', async () => {
  for (const assignment of [null, { ...ASSIGNMENT, state: 'cancelled' }]) {
    for (const path of ['/wallet/method-removal', '/wallet/method-source']) {
      const { home } = await homeOf(path, { accountId: ACCOUNT_ID }, assignment);
      expect(home).toEqual({ kind: 'absent' });
    }
    const statement = { walletId: ACCOUNT_ID };
    const { home } = await homeOf('/wallet/email-otp/statement', statement, assignment);
    expect(home).toMatchObject({ kind: 'rejected' });
  }
});

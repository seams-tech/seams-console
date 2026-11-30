import { expect, test } from '@playwright/test';
import type * as PoliciesApi from '../../apps/wallet-console/src/products/wallet/policy-engine/consolePoliciesApi';
import { answerConsoleRequests, loadConsoleModule } from './helpers/consoleModules';

// The Console serves a Wallet request from the lane of the environment that the request names.

const PAGE = { projectId: 'project_1', environmentId: 'project_1:dev' };

test('a runtime snapshot goes to the lane of the environment that it publishes', async () => {
  const api = await loadConsoleModule<typeof PoliciesApi>(
    'src/products/wallet/policy-engine/consolePoliciesApi.ts',
  );
  const sent: Request[] = [];
  const restore = answerConsoleRequests({ ok: true }, sent);
  try {
    await api.publishCurrentDashboardRuntimeSnapshot(PAGE, {
      projectId: 'project_2',
      environmentId: 'project_2:prod',
    });
    // A policy of an environment can name no project: the page's project is the one checked.
    await api.publishCurrentDashboardRuntimeSnapshot(PAGE, { environmentId: 'project_1:prod' });
  } finally {
    restore();
  }
  const named = sent.map((request) => [
    request.headers.get('x-console-project-id'),
    request.headers.get('x-console-environment-id'),
  ]);
  expect(named).toEqual([
    ['project_2', 'project_2:prod'],
    ['project_1', 'project_1:prod'],
  ]);
  expect(await Promise.all(sent.map((request) => request.json()))).toEqual([
    { environmentId: 'project_2:prod', projectId: 'project_2' },
    { environmentId: 'project_1:prod' },
  ]);
});

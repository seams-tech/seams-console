import { build } from 'esbuild';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const appRoot = path.resolve(import.meta.dirname, '../../../apps/wallet-console');
const CONSOLE_BASE_URL = 'https://console.example.test';

/** Bundles one Console API module for Node. The deployment and the Wallet SDK are stubs. */
export async function loadConsoleModule<T>(relativePath: string): Promise<T> {
  const result = await build({
    entryPoints: [path.join(appRoot, relativePath)],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    tsconfig: path.join(appRoot, 'tsconfig.json'),
    logLevel: 'silent',
    plugins: [
      {
        name: 'console-stubs',
        setup(builder) {
          builder.onResolve({ filter: /^(@core\/runtime|@seams\/wallet\/advanced)$/ }, (args) => ({
            path: args.path,
            namespace: 'stub',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({
            loader: 'js',
            contents:
              args.path === '@core/runtime'
                ? `export const getActiveFrontendDeployment = () => ({ consoleBaseUrl: '${CONSOLE_BASE_URL}' });`
                : [
                    'export const parseWalletSessionLimits = (value) => value;',
                    'export const keccak256Bytes = () => new Uint8Array(32);',
                  ].join('\n'),
          }));
        },
      },
    ],
  });
  const directory = mkdtempSync(path.join(tmpdir(), 'console-decoders-'));
  const file = path.join(directory, 'module.mjs');
  writeFileSync(file, result.outputFiles[0]?.text ?? '');
  try {
    return (await import(pathToFileURL(file).href)) as T;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * Answers every Console request with one JSON body until the returned function runs. Each request
 * goes into `sent` when the caller gives it.
 */
export function answerConsoleRequests(body: unknown, sent?: Request[]): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    sent?.push(new Request(input, init));
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  return () => {
    globalThis.fetch = original;
  };
}

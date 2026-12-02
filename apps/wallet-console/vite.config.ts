import { createRequire } from 'node:module';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { translate } from './src/marketing/i18n/catalog';
import {
  parseWalletRoute,
  assertNeverWalletPage,
  walletPages,
  locales,
  walletPagePath,
  type Locale,
  type WalletPage,
} from './src/marketing/i18n/locale';
import { translate as translateFeatures } from './src/pages/features/catalog';
import { translate as translatePricing } from './src/pages/pricing/catalog';

const walletSiteUrl = new URL(process.env.VITE_WALLET_SITE_ORIGIN || 'https://seams.sh/');
walletSiteUrl.pathname = `${walletSiteUrl.pathname.replace(/\/$/, '')}/`;

function pageUrl(page: WalletPage, locale: Locale): string {
  return new URL(walletPagePath(walletSiteUrl.pathname, page, locale), walletSiteUrl).href;
}

function normalizePageRoute(
  request: IncomingMessage,
  response: ServerResponse,
  next: () => void,
): void {
  const url = new URL(request.url || '/', walletSiteUrl);
  if (!/\/(?:ja|pricing|features)$/.test(url.pathname)) {
    next();
    return;
  }
  response.writeHead(301, { Location: `${url.pathname}/${url.search}` });
  response.end();
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function pageText(page: WalletPage, language: Locale): { title: string; description: string } {
  switch (page) {
    case 'pricing':
      return {
        title: translatePricing(language, 'pricingPageTitle'),
        description: translatePricing(language, 'pricingDescription'),
      };
    case 'features':
      return {
        title: translateFeatures(language, 'featuresPageTitle'),
        description: translateFeatures(language, 'featuresDescription'),
      };
    case 'home':
      return {
        title: translate(language, 'pageTitle'),
        description: translate(language, 'pageDescription'),
      };
    default:
      return assertNeverWalletPage(page);
  }
}

function languageHtml(html: string, page: WalletPage, language: Locale): string {
  const english = pageUrl(page, 'en');
  const japanese = pageUrl(page, 'ja');
  const canonical = language === 'ja' ? japanese : english;
  const text = pageText(page, language);
  const title = escapeHtml(text.title);
  const description = escapeHtml(text.description);
  const image = new URL('/wallet-social.png', walletSiteUrl).href;
  const structuredData = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: text.title,
    description: text.description,
    url: canonical,
    inLanguage: language,
    publisher: { '@type': 'Organization', name: 'Seams', url: 'https://seams.sh/' },
  }).replaceAll('<', '\\u003c');
  const metadata = `
    <meta data-wallet-meta name="description" content="${description}" />
    <link data-wallet-meta rel="canonical" href="${escapeHtml(canonical)}" />
    <link data-wallet-meta rel="alternate" hreflang="en" href="${escapeHtml(english)}" />
    <link data-wallet-meta rel="alternate" hreflang="ja" href="${escapeHtml(japanese)}" />
    <link data-wallet-meta rel="alternate" hreflang="x-default" href="${escapeHtml(english)}" />
    <meta data-wallet-meta property="og:type" content="website" />
    <meta data-wallet-meta property="og:title" content="${title}" />
    <meta data-wallet-meta property="og:description" content="${description}" />
    <meta data-wallet-meta property="og:url" content="${escapeHtml(canonical)}" />
    <meta data-wallet-meta property="og:locale" content="${language === 'ja' ? 'ja_JP' : 'en_US'}" />
    <meta data-wallet-meta property="og:locale:alternate" content="${language === 'ja' ? 'en_US' : 'ja_JP'}" />
    <meta data-wallet-meta property="og:image" content="${escapeHtml(image)}" />
    <meta data-wallet-meta property="og:image:width" content="1200" />
    <meta data-wallet-meta property="og:image:height" content="630" />
    <meta data-wallet-meta property="og:image:alt" content="Seams Wallet — Embedded wallets with passkeys" />
    <meta data-wallet-meta name="twitter:card" content="summary_large_image" />
    <meta data-wallet-meta name="twitter:image" content="${escapeHtml(image)}" />
    <meta data-wallet-meta name="twitter:title" content="${title}" />
    <meta data-wallet-meta name="twitter:description" content="${description}" />
    <script data-wallet-meta type="application/ld+json">${structuredData}</script>`;
  return html
    .replace(/<html lang="[^"]*"/, `<html lang="${language}"`)
    .replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`)
    .replace(/\s*<(?:meta|link) data-wallet-meta[^>]*>/g, '')
    .replace(/\s*<script data-wallet-meta[^>]*>[\s\S]*?<\/script>/g, '')
    .replace('</head>', `${metadata}\n  </head>`);
}

const walletLanguagePages: Plugin = {
  name: 'wallet-language-pages',
  enforce: 'post',
  configureServer(server) {
    server.middlewares.use(normalizePageRoute);
  },
  configurePreviewServer(server) {
    server.middlewares.use(normalizePageRoute);
  },
  transformIndexHtml(html, context) {
    if (context.path.includes('/showcase/')) {
      return html.replace('</head>', '<meta name="robots" content="noindex" /></head>');
    }
    const url = new URL(context.originalUrl || context.path, walletSiteUrl);
    const route = parseWalletRoute(url, walletSiteUrl.pathname);
    if (route.kind === 'not-found') return html;
    return languageHtml(html, route.page, route.locale);
  },
  async generateBundle(_options, bundle) {
    const entry = bundle['index.html'];
    if (!entry || entry.type !== 'asset' || typeof entry.source !== 'string') {
      throw new Error('Wallet marketing build requires index.html');
    }
    const urls: string[] = [];
    this.emitFile({
      type: 'asset',
      fileName: '404.html',
      source: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex">
    <title>Page not found | Seams</title>
  </head>
  <body>
    <main>
      <h1>Page not found</h1>
      <p>This address does not match a public page.</p>
      <a href="/">Seams Wallet</a>
    </main>
  </body>
</html>`,
    });
    this.emitFile({
      type: 'asset',
      fileName: 'robots.txt',
      source: `User-agent: *\nAllow: /\n\nSitemap: ${new URL('sitemap.xml', walletSiteUrl).href}\n`,
    });
    const appRoot = fileURLToPath(new URL('.', import.meta.url));
    const renderer = await createServer({
      configFile: false,
      root: appRoot,
      mode: 'production',
      plugins: [react()],
      resolve: {
        alias: { '@': `${appRoot}src`, '@core': `${appRoot}src/core` },
        dedupe: ['react', 'react-dom'],
      },
      ssr: { noExternal: ['@seams-internal/site-navbar', '@seams-internal/grain-field'] },
      server: { middlewareMode: true },
      appType: 'custom',
    });
    const template = entry.source;
    try {
      const { renderMarketingPage } = await renderer.ssrLoadModule('/src/marketing/render.tsx');
      for (const page of walletPages) {
        const english = escapeHtml(pageUrl(page, 'en'));
        const japanese = escapeHtml(pageUrl(page, 'ja'));
        const alternates = `<xhtml:link rel="alternate" hreflang="en" href="${english}"/><xhtml:link rel="alternate" hreflang="ja" href="${japanese}"/><xhtml:link rel="alternate" hreflang="x-default" href="${english}"/>`;
        for (const locale of locales) {
          const html = languageHtml(template, page, locale)
            .split('<div id="root"></div>')
            .join(
              `<div id="root" data-rendered="true">${renderMarketingPage({ page, locale })}</div>`,
            );
          // the English home page is the bundle's own index.html
          if (page !== 'home' || locale !== 'en') {
            this.emitFile({
              type: 'asset',
              fileName: `${walletPagePath('', page, locale).slice(1)}index.html`,
              source: html,
            });
          } else {
            entry.source = html;
          }
          urls.push(`  <url><loc>${locale === 'ja' ? japanese : english}</loc>${alternates}</url>`);
        }
      }
    } finally {
      await renderer.close();
    }
    this.emitFile({
      type: 'asset',
      fileName: 'sitemap.xml',
      source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>\n`,
    });
  },
};

// The SDK's VoiceID card renders the voice-glow React component with Preact, and
// the SDK's own iframe build maps its React imports to preact/compat. The showcase
// does the same for that one package, so the page's React stays untouched.
const voiceGlowOnPreact: Plugin = {
  name: 'seams-voice-glow-on-preact',
  enforce: 'pre',
  resolveId(source, importer) {
    if (!importer || !/[\\/]voice-glow[\\/]/.test(importer)) return null;
    if (source === 'react' || source === 'react-dom') {
      return this.resolve('preact/compat', importer, { skipSelf: true });
    }
    if (source === 'react/jsx-runtime') {
      return this.resolve('preact/jsx-runtime', importer, { skipSelf: true });
    }
    return null;
  },
};

export default defineConfig(() => {
  const appRoot = fileURLToPath(new URL('.', import.meta.url));
  const appSrc = `${appRoot}src`;
  const base = process.env.VITE_ASSET_BASE_PATH || '/';
  // The homepage showcase renders the installed SDK release's own wallet
  // surfaces, which the package does not export.
  const packageRequire = createRequire(import.meta.url);
  const walletUi = `${dirname(packageRequire.resolve('@seams/mpc-wallet/package.json'))}/dist/esm`;
  return {
    base,
    plugins: [react(), walletLanguagePages, voiceGlowOnPreact],
    server: {
      host: 'localhost',
      port: 4005,
      strictPort: true,
    },
    // Served as source, so voiceGlowOnPreact also resolves its imports in dev, and
    // voice-glow and the pre-bundled SDK surfaces share one Preact.
    optimizeDeps: { exclude: ['voice-glow', 'preact'] },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': appSrc,
        '@core': `${appSrc}/core`,
        '@wallet-product': `${appSrc}/products/wallet`,
        '@app': `${appSrc}/app`,
        '@wallet-ui': walletUi,
      },
    },
    build: {
      outDir: 'dist',
      sourcemap: true,
      rolldownOptions: {
        input: {
          main: `${appRoot}index.html`,
          showcaseAccount: `${appRoot}showcase/account/index.html`,
          showcaseAuthentication: `${appRoot}showcase/authentication/index.html`,
          showcaseTransaction: `${appRoot}showcase/transaction/index.html`,
          showcaseVoiceId: `${appRoot}showcase/voiceid/index.html`,
          showcaseCheckout: `${appRoot}showcase/checkout/index.html`,
          showcaseCheckoutPage: `${appRoot}showcase/checkout/page/index.html`,
          showcaseCheckoutWallet: `${appRoot}showcase/checkout/wallet/index.html`,
          showcaseMotion: `${appRoot}showcase/motion/index.html`,
          showcaseCredentials: `${appRoot}showcase/motion/credentials/index.html`,
          showcasePolicy: `${appRoot}showcase/motion/policy/index.html`,
          showcaseInterlock: `${appRoot}showcase/motion/interlock/index.html`,
          showcaseSelfHostable: `${appRoot}showcase/motion/self-hostable/index.html`,
          showcaseDelegation: `${appRoot}showcase/motion/delegation/index.html`,
        },
      },
    },
  };
});
